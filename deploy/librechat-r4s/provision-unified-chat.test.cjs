const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { SYSTEM_AGENTS } = require('./chat-features.cjs');
const { provisionUnifiedChat } = require('./provision-unified-chat.cjs');

function fixture({ admin = true, roles = true } = {}) {
  const records = new Map([['private-drawing-agent', { id: 'private-drawing-agent', tools: ['image_gen_oai'] }]]);
  const grants = [], reads = [], writes = [];
  const constants = { PrincipalType: { USER: 'user', ROLE: 'role', PUBLIC: 'public' },
    ResourceType: { AGENT: 'agent' }, AccessRoleIds: { AGENT_OWNER: 'agent_owner', AGENT_VIEWER: 'agent_viewer' },
    SystemRoles: { USER: 'USER', ADMIN: 'ADMIN' }, PermissionBits: { VIEW: 1 } };
  const mongoose = { models: { User: { findOne: query => ({ select: () => ({ sort: () => ({
    lean: async () => query._id ? { _id: query._id } : admin ? { _id: 'admin-id' } : null,
  }) }) }) } } };
  const db = {
    findRoleByIdentifier: async id => roles ? { resourceType: 'agent', permBits: id === 'agent_viewer' ? 1 : 15 } : null,
    getAgent: async ({ id }) => { reads.push(id); return records.get(id) || null; },
    createAgent: async record => {
      writes.push(record.id);
      const saved = { ...record, _id: `record-${record.id}` };
      records.set(record.id, saved);
      return saved;
    },
  };
  return { agents: SYSTEM_AGENTS, constants, db, mongoose, records, grants, reads, writes,
    grantPermission: async grant => { grants.push(grant); } };
}

test('all signed-in roles receive VIEW only; private assistants are untouched', async () => {
  const f = fixture(), privateAgent = structuredClone(f.records.get('private-drawing-agent'));
  const result = await provisionUnifiedChat(f);
  assert.equal(result.created.length, 4);
  assert.deepEqual(f.reads, SYSTEM_AGENTS.map(agent => agent.id));
  assert.deepEqual(f.records.get('private-drawing-agent'), privateAgent);
  assert.equal(f.grants.length, 12);
  const roleGrants = f.grants.filter(grant => grant.principalType === 'role');
  assert.equal(roleGrants.length, 8);
  assert.ok(roleGrants.every(grant => grant.accessRoleId === 'agent_viewer'));
  assert.ok(!f.grants.some(grant => grant.principalType === 'public' || grant.resourceType !== 'agent'));
  assert.ok(f.writes.every(id => id.startsWith('agent_xwork_chat_')));
});

test('a retry reuses the same assistants without creating duplicates', async () => {
  const f = fixture();
  await provisionUnifiedChat(f);
  const second = await provisionUnifiedChat(f);
  assert.deepEqual(second.created, []);
  assert.equal(second.reused.length, 4);
  assert.equal(f.writes.length, 4);
});

test('a reserved ID collision aborts before creating or sharing any assistant', async () => {
  const f = fixture();
  f.records.set(SYSTEM_AGENTS[3].id, { ...SYSTEM_AGENTS[3], author: 'another-owner' });
  await assert.rejects(provisionUnifiedChat(f), /needs review/);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.grants, []);
});

test('administrator and installed access roles are required before any write', async () => {
  for (const options of [{ admin: false }, { roles: false }]) {
    const f = fixture(options);
    await assert.rejects(provisionUnifiedChat(f));
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.grants, []);
  }
});

test('a modified viewer role cannot silently give every user editing rights', async () => {
  const f = fixture();
  f.db.findRoleByIdentifier = async () => ({ resourceType: 'agent', permBits: 3 });
  await assert.rejects(provisionUnifiedChat(f), /VIEW only/);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.grants, []);
});

test('an explicit existing owner works without promoting an account to administrator', async () => {
  const f = fixture({ admin: false });
  f.ownerId = '000000000000000000000001';
  await provisionUnifiedChat(f);
  assert.ok([...f.records.values()].filter(agent => agent.id.startsWith('agent_xwork_chat_'))
    .every(agent => agent.author === f.ownerId));
  delete f.ownerId;
  const second = await provisionUnifiedChat(f);
  assert.equal(second.reused.length, 4);
  assert.equal(f.writes.length, 4);
});

for (const managed of [false,true]) test(`container entry point preserves definitions${managed ? ' and AI-managed models' : ''}`, async () => {
  const f = fixture(), exits = [], logs = [];
  if (managed) {
    await provisionUnifiedChat(f); f.writes.length = 0; f.grants.length = 0;
    for (const agent of f.records.values()) agent.name = '后台设置的名称';
    f.mongoose.connection = { db: { collection: () => ({ findOne: async () => ({version:3,value:{agent:{instructions:'保存的指令'}}}) }) } };
  }
  f.mongoose.set = () => {};
  f.mongoose.connect = async () => {};
  f.mongoose.disconnect = async () => {};
  let finish;
  const finished = new Promise(resolve => { finish = resolve; });
  const context = { module: { exports: {} },
    process: { argv: ['node', 'xwork-features-provision'], env: {}, exit(code) { exits.push(code); finish(); } },
    console: { log: value => logs.push(value), error: value => logs.push(value) },
    require(name) {
      if (name === 'module-alias') return { addAlias() { context.module.exports = undefined; } };
      if (name === 'mongoose') return f.mongoose;
      if (name === '/app/api/db/models') return {};
      if (name === '/app/api/models') return f.db;
      if (name === '/app/api/server/services/PermissionService') return { grantPermission: f.grantPermission };
      if (name === 'librechat-data-provider') return f.constants;
      throw new Error(`Unexpected import: ${name}`);
    } };
  const source = ['chat-features.cjs', 'provision-unified-chat.cjs']
    .map(file => fs.readFileSync(path.join(__dirname, file), 'utf8')).join('\n');
  vm.runInNewContext(source, context);
  await finished;
  assert.deepEqual(exits, [0], logs.join('\n'));
  assert.equal(f.writes.length, managed ? 0 : 4);
  if (managed) {assert.equal(f.grants.length,0);assert.ok(logs.some(value=>value.includes('managedByAI')));}
});
