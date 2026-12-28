import { createDb } from '../src/db.js';
import { record } from '../src/lib/audit.js';
import { hashPassword, temporaryPassword } from '../src/lib/passwords.js';
import { dueDates, moveClock } from '../src/lib/workflow.js';
import { createCompany } from '../src/modules/companies.js';
import { loadScriptConfig } from './env.js';

const HOUR = 3_600_000;
const now = Date.now();

// Generador con semilla: los datos de demostración salen siempre iguales.
let seed = 20;
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
  return seed / 2_147_483_648;
};
const pick = (list) => list[Math.floor(random() * list.length)];

const COMPANIES = [
  {
    name: 'Clínica Los Aromos', slug: 'los-aromos', domain: 'losaromos.example', tickets: 64,
    team: ['Daniela Fuentes', 'Matías Rojas', 'Carolina Vidal'],
    people: ['Andrés Soto', 'Valentina Pérez', 'Jorge Muñoz', 'Paula Henríquez', 'Ignacia Lagos'],
  },
  {
    name: 'Transportes Quillay', slug: 'quillay', domain: 'quillay.example', tickets: 31,
    team: ['Rodrigo Araya', 'Fernanda Castillo'],
    people: ['Luis Contreras', 'Marcela Tapia', 'Esteban Riquelme'],
  },
];
const CASES = [
  ['No puedo entrar al correo', 'Desde esta mañana me pide la contraseña una y otra vez.', 'Accesos y cuentas', 'high'],
  ['Crear cuenta para persona nueva', 'Ingresa el lunes al área de administración. Necesita correo y carpeta compartida.', 'Accesos y cuentas', 'normal'],
  ['La impresora del segundo piso no responde', 'Se queda en cola y no imprime. Ya la apagué y encendí.', 'Equipos', 'normal'],
  ['El notebook se apaga solo', 'Pasa cuando está sin el cargador, aunque marque 60 %.', 'Equipos', 'high'],
  ['Sin internet en la recepción', 'No carga ninguna página en los dos equipos y estamos atendiendo público.', 'Red y conexión', 'urgent'],
  ['La VPN se desconecta cada diez minutos', 'Trabajo desde la casa y pierdo lo que estoy haciendo.', 'Red y conexión', 'high'],
  ['Instalar lector de PDF', 'Lo necesito para firmar documentos.', 'Programas', 'low'],
  ['La planilla de turnos no abre', 'Dice que el archivo está dañado. La última copia es del viernes.', 'Programas', 'high'],
  ['Pedir un segundo monitor', 'Trabajo con dos sistemas a la vez.', 'Equipos', 'low'],
  ['No llegan los correos de un proveedor', 'Ellos dicen que los envían, pero no están ni en spam.', 'Otras consultas', 'normal'],
];
const ANSWERS = ['Gracias por avisar, lo estoy revisando.', 'Ya lo tomé. Te cuento en un rato.', 'Hola, voy a revisarlo ahora.'];
const QUESTIONS = ['¿Me puedes mandar el mensaje exacto que aparece?', '¿A qué hora puedo pasar a verlo?'];
const SOLUTIONS = ['Quedó funcionando. Avísame si vuelve a pasar.', 'Listo, ya puedes usarlo.', 'Hice el cambio y lo probé contigo por teléfono.'];

const db = await createDb(loadScriptConfig().admin);
try {
  if (await db.forPlatform().one('SELECT TOP 1 id FROM companies')) {
    throw new Error('La base ya tiene empresas. Los datos de demostración solo se cargan en una base vacía.');
  }
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  const accounts = [];

  await db.forPlatform().transaction(async (platform) => {
    for (const definition of COMPANIES) {
      const company = await createCompany(platform, definition);
      const tx = platform.asCompany(company.id);
      const addUser = async (name, role) => {
        const local = name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').split(' ')[0];
        const email = `${local}@${definition.domain}`;
        const { id } = await tx.one(
          `INSERT INTO users (company_id, email, name, role, password_hash, must_change_password)
           OUTPUT inserted.id VALUES (@companyId, @email, @name, @role, @passwordHash, 0)`,
          { companyId: company.id, email, name, role, passwordHash },
        );
        return { id, email, name, role };
      };
      const team = [];
      for (const [i, name] of definition.team.entries()) team.push(await addUser(name, i === 0 ? 'admin' : 'agent'));
      const people = [];
      for (const name of definition.people) people.push(await addUser(name, 'requester'));
      accounts.push([company, team[0]], [company, team[1]], [company, people[0]]);

      await addTickets(tx, { team, people, count: definition.tickets });
      await record(tx, { action: 'demo.seeded', entity: 'company', entityId: company.id });
    }
  });
  await db.forIdentity().run(
    `INSERT INTO users (email, name, role, password_hash, must_change_password)
     VALUES ('operacion@mesa.example', 'Operación', 'platform', @passwordHash, 0)`,
    { passwordHash },
  );

  console.log(`Datos de demostración cargados. Todas las cuentas usan la contraseña: ${password}\n`);
  const role = { admin: 'administración', agent: 'atención', requester: 'solicitante' };
  for (const [company, user] of accounts) {
    console.log(`  ${company.slug.padEnd(12)} ${user.email.padEnd(28)} ${role[user.role]}`);
  }
  console.log(`  ${'plataforma'.padEnd(12)} ${'operacion@mesa.example'.padEnd(28)} operación de la plataforma`);
} finally {
  await db.close();
}

async function addTickets(tx, { team, people, count }) {
  const categories = await tx.all('SELECT id, name FROM categories');
  const policies = Object.fromEntries(
    (await tx.all('SELECT priority, response_minutes AS responseMinutes, resolve_minutes AS resolveMinutes FROM sla_policies'))
      .map((p) => [p.priority, p]),
  );

  // Las más antiguas primero, para que la numeración siga las fechas.
  const ages = Array.from({ length: count }, (_, i) => (i < 9 ? random() * 60 : random() * 80 * 24)).sort((a, b) => b - a);
  for (const [index, age] of ages.entries()) {
    const [subject, description, categoryName, priority] = pick(CASES);
    const createdAt = new Date(now - age * HOUR);
    const policy = policies[priority];
    const requester = pick(people);
    const agent = pick(team);
    const messages = [];
    const say = (author, kind, at, body, data = null) => messages.push({ author, kind, at, body, data });
    let ticket = {
      status: 'open', assigneeId: null, firstResponseAt: null, stoppedAt: null, pausedMs: 0, resolvedAt: null,
      ...dueDates({ createdAt }, policy),
    };
    // Un hecho ocurre solo si su hora ya pasó: así las recientes quedan a medio camino.
    let at = createdAt.getTime();
    const advance = (minutes) => {
      at += minutes * 60_000;
      return at < now;
    };
    const move = (to, who) => {
      ticket = { ...moveClock(ticket, to, new Date(at)), status: to };
      say(who, 'event', at, null, { field: 'status', to });
    };

    if (advance(policy.responseMinutes * (0.15 + random() * 0.95))) {
      ticket.firstResponseAt = new Date(at);
      ticket.assigneeId = agent.id;
      say(agent, 'reply', at, pick(ANSWERS));
      move('in_progress', agent);
      const asks = random() < 0.35;
      if (asks && advance(policy.resolveMinutes * 0.1)) {
        say(agent, 'reply', at, pick(QUESTIONS));
        move('waiting', agent);
        if (advance(60 + random() * 4000)) {
          say(requester, 'reply', at, 'Sí, ahora te lo envío.');
          move('in_progress', requester);
        }
      }
      // Algunas recientes quedan sin resolver, para que haya vencidas que atender.
      const stalled = ticket.status === 'waiting' || (age < 240 && random() < 0.35);
      if (!stalled && advance(policy.resolveMinutes * (0.1 + random() * 0.95))) {
        say(agent, 'reply', at, pick(SOLUTIONS));
        move('resolved', agent);
        ticket.resolvedAt = new Date(at);
        if (advance(120 + random() * 1200)) move('closed', requester);
      }
    }

    const { id } = await tx.one(
      `INSERT INTO tickets (company_id, number, subject, description, status, priority, category_id, requester_id,
                            assignee_id, created_at, updated_at, response_due_at, first_response_at, resolve_due_at,
                            stopped_at, paused_ms, resolved_at)
       OUTPUT inserted.id
       VALUES (@companyId, @number, @subject, @description, @status, @priority, @categoryId, @requesterId,
               @assigneeId, @createdAt, @updatedAt, @responseDueAt, @firstResponseAt, @resolveDueAt,
               @stoppedAt, @pausedMs, @resolvedAt)`,
      {
        companyId: tx.companyId, number: index + 1, subject, description, priority, createdAt, requesterId: requester.id,
        categoryId: categories.find((c) => c.name === categoryName).id,
        updatedAt: new Date(messages.at(-1)?.at ?? createdAt), ...ticket, pausedMs: Math.round(ticket.pausedMs),
      },
    );
    for (const m of messages) {
      await tx.run(
        `INSERT INTO ticket_messages (company_id, ticket_id, author_id, kind, body, data, created_at)
         VALUES (@companyId, @id, @authorId, @kind, @body, @data, @at)`,
        { companyId: tx.companyId, id, authorId: m.author.id, kind: m.kind, body: m.body, data: m.data && JSON.stringify(m.data), at: new Date(m.at) },
      );
    }
  }
  await tx.run('UPDATE companies SET next_ticket_number = @next WHERE id = @companyId', { next: count + 1, companyId: tx.companyId });
}
