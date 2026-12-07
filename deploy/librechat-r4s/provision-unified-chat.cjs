'use strict';

// Only the reserved built-in assistants are managed here. No conversations,
// user files or user-created agents are read or changed.
async function provisionUnifiedChat({ agents, db, mongoose, grantPermission, constants, ownerId }) {
  const { PrincipalType, ResourceType, AccessRoleIds, SystemRoles, PermissionBits } = constants;
  if (ownerId && !/^[a-f0-9]{24}$/i.test(ownerId)) throw new Error('Invalid assistant owner ID.');
  const existing = await Promise.all(agents.map(agent => db.getAgent({ id: agent.id })));
  let owner = await mongoose.models.User.findOne(ownerId ? { _id: ownerId } : { role: SystemRoles.ADMIN })
    .select('_id').sort({ createdAt: 1, _id: 1 }).lean();
  if (!owner && !ownerId) {
    const previousOwners = [...new Set(existing.filter(Boolean).map(agent => String(agent.author)))];
    if (previousOwners.length === 1) {
      owner = await mongoose.models.User.findOne({ _id: previousOwners[0] }).select('_id').sort({ _id: 1 }).lean();
    }
  }
  if (!owner) throw new Error('Specify an existing assistant owner with XWORK_CHAT_OWNER_ID.');
  const roles = await Promise.all([AccessRoleIds.AGENT_OWNER, AccessRoleIds.AGENT_VIEWER]
    .map(id => db.findRoleByIdentifier(id)));
  if (roles.some(role => !role || role.resourceType !== ResourceType.AGENT)) {
    throw new Error('The installed Agent access roles are unavailable.');
  }
  if (roles[1].permBits !== PermissionBits.VIEW) {
    throw new Error('The Agent viewer role must grant VIEW only.');
  }
  // Check every reserved ID before making any write. Never overwrite an agent
  // whose identity, owner, tools or instructions differ from this deployment.
  for (let index = 0; index < agents.length; index++) {
    const current = existing[index], expected = agents[index];
    if (!current) continue;
    if (String(current.author) !== String(owner._id) ||
        ['name', 'model', 'provider', 'instructions'].some(key => current[key] !== expected[key]) ||
        JSON.stringify(current.tools) !== JSON.stringify(expected.tools)) {
      throw new Error(`Reserved assistant needs review: ${expected.id}`);
    }
  }
  const created = [], reused = [];
  for (let index = 0; index < agents.length; index++) {
    const definition = agents[index];
    const agent = existing[index] || await db.createAgent({ ...definition, author: owner._id,
      authorName: 'Xwork', model_parameters: {}, end_after_tools: false });
    (existing[index] ? reused : created).push(agent.id);
    await grantPermission({ principalType: PrincipalType.USER, principalId: owner._id,
      resourceType: ResourceType.AGENT, resourceId: agent._id,
      accessRoleId: AccessRoleIds.AGENT_OWNER, grantedBy: owner._id });
    for (const role of [SystemRoles.USER, SystemRoles.ADMIN]) {
      await grantPermission({ principalType: PrincipalType.ROLE, principalId: role,
        resourceType: ResourceType.AGENT, resourceId: agent._id,
        accessRoleId: AccessRoleIds.AGENT_VIEWER, grantedBy: owner._id });
    }
  }
  return { created, reused, viewerRoles: [SystemRoles.USER, SystemRoles.ADMIN] };
}

module.exports.provisionUnifiedChat = provisionUnifiedChat;

// configure-chat-features.sh prepends chat-features.cjs, so the container uses
// exactly the same assistant definitions as the configuration generator.
if (process.argv.includes('xwork-features-provision')) {
  (async () => {
    const agents = module.exports.SYSTEM_AGENTS;
    if (!Array.isArray(agents) || agents.length !== 4) throw new Error('Missing built-in assistant definitions.');
    require('module-alias').addAlias('~', '/app/api');
    const mongoose = require('mongoose');
    // Provisioning uses existing collections/indexes; avoid initializing every
    // application model's indexes through this short-lived connection.
    mongoose.set('autoCreate', false);
    mongoose.set('autoIndex', false);
    mongoose.set('bufferCommands', false);
    require('/app/api/db/models');
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await mongoose.connect(process.env.MONGO_URI, { maxPoolSize: 2,
            autoCreate: false, autoIndex: false, bufferCommands: false,
            serverSelectionTimeoutMS: 15000, connectTimeoutMS: 10000, socketTimeoutMS: 15000 });
          break;
        } catch (error) {
          if (attempt === 3) throw error;
          await mongoose.disconnect();
          console.error(`Database connection retry ${attempt}/3.`);
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
      }
      const db = require('/app/api/models');
      const { grantPermission } = require('/app/api/server/services/PermissionService');
      const constants = require('librechat-data-provider');
      const aiSettings = mongoose.connection?.db
        ? await mongoose.connection.db.collection('xwork_ai_settings').findOne({ _id: 'settings' }) : null;
      // The AI runtime owns names, instructions and the dynamic model catalog.
      // Its startup validates/reconciles reserved agents without resetting saved settings.
      if (aiSettings?.version > 0) {
        const current = await Promise.all(agents.map(a => db.getAgent({ id: a.id })));
        if (current.some((a,i) => !a || a.provider !== agents[i].provider || a.model !== agents[i].model)) {
          throw new Error('Reserved assistant identity needs review.');
        }
        console.log(JSON.stringify({ managedByAI: true, retained: current.map(a => a.id) }));
        return;
      }
      const managedInstructions = aiSettings?.value?.agent?.instructions;
      const definitions = typeof managedInstructions === 'string' && managedInstructions.length <= 8000 && managedInstructions
        ? agents.map(agent => ({ ...agent, instructions: managedInstructions })) : agents;
      const result = await provisionUnifiedChat({ agents: definitions,
        db, mongoose, grantPermission, constants, ownerId: process.env.XWORK_CHAT_OWNER_ID || undefined });
      console.log(JSON.stringify(result));
    } finally {
      await mongoose.disconnect();
    }
  })().then(() => process.exit(0)).catch(error => {
    console.error('Unified assistant setup failed; no credentials were printed. Review reserved IDs, owner and database access.');
    const expected = /^(Invalid assistant owner|Specify an existing assistant owner|The installed Agent|The Agent viewer|Reserved assistant)/;
    console.error(JSON.stringify({ name: error.name,
      message: expected.test(error.message || '') ? error.message : undefined,
      validationFields: error.errors ? Object.keys(error.errors) : undefined,
      frames: String(error.stack || '').split('\n').slice(1, 4) }));
    process.exit(1);
  });
}
