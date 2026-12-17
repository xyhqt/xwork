const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function loadRefresh(getFiles, refreshS3FileUrls) {
  const context = {
    module: { exports: {} },
    require(name) {
      if (name === '~/models') return { getFiles, batchUpdateFiles() {} };
      if (name === '@librechat/api') return { refreshS3FileUrls };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  };
  vm.runInNewContext(fs.readFileSync(__dirname + '/r2-refresh.cjs', 'utf8'), context);
  return context.module.exports.refreshR2MessageResponse;
}

test('history signs only canonical images owned by the requesting user', async () => {
  let query;
  const refresh = loadRefresh(async filter => {
    query = filter;
    return [
      { file_id: 'own-image', source: 's3', type: 'image/webp', filepath: 'fresh-owned', storageKey: 'images/owner/image' },
      { file_id: 'own-document', source: 's3', type: 'application/pdf', filepath: 'document' },
    ];
  }, async images => {
    assert.equal(images.length, 1);
    assert.equal(images[0].file_id, 'own-image');
    return images;
  });
  const original = { messages: [{ messageId: 'message', text: 'Unchanged text', files: [
    { file_id: 'own-image', filepath: 'forged-client-path', width: 240 },
    { file_id: 'foreign-image', filepath: 'foreign-expired' },
    { file_id: 'own-document', filepath: 'original-document' },
  ] }], nextCursor: 'cursor' };
  const result = await refresh('owner', original);
  assert.equal(query.user, 'owner');
  assert.equal(query.file_id.$in.length, 3);
  assert.equal(result.messages[0].files[0].filepath, 'fresh-owned');
  assert.equal(result.messages[0].files[0].storageKey, 'images/owner/image');
  assert.equal(result.messages[0].files[0].width, 240);
  assert.equal(result.messages[0].files[1].filepath, 'foreign-expired');
  assert.equal(result.messages[0].files[2].filepath, 'original-document');
  assert.equal(result.messages[0].text, original.messages[0].text);
  assert.equal(result.nextCursor, original.nextCursor);
  assert.equal(original.messages[0].files[0].filepath, 'forged-client-path');
});

test('array history and generated-image attachments are refreshed without adding unrelated rows', async () => {
  const refresh = loadRefresh(async () => [
    { file_id: 'image', source: 's3', type: 'image/png', filepath: 'fresh' },
  ], async files => files);
  const result = await refresh('owner', [{ messageId: 'one', attachments: [{ file_id: 'image', filepath: 'expired' }] }]);
  assert.equal(result.length, 1);
  assert.equal(result[0].attachments.length, 1);
  assert.equal(result[0].attachments[0].filepath, 'fresh');
});

test('unrelated responses and missing identity do not query or sign files', async () => {
  const refresh = loadRefresh(() => { throw new Error('Unexpected file query'); }, () => { throw new Error('Unexpected signing'); });
  for (const response of [null, { error: 'Conversation not found' }, { messages: [{ text: 'Text only' }] }]) {
    assert.equal(await refresh('owner', response), response);
  }
  const response = [{ files: [{ file_id: 'image' }] }];
  assert.equal(await refresh(null, response), response);
});

test('file lookup and signing failures preserve authorized message history for retry', async () => {
  const response = { messages: [{ text: 'Conversation text', files: [{ file_id: 'picture' }] }] };
  const fail = async () => { throw new Error('Temporary outage'); };
  for (const refresh of [loadRefresh(fail, fail), loadRefresh(async () => [
    { file_id: 'picture', source: 's3', type: 'image/webp' },
  ], fail)]) {
    assert.equal(await refresh('owner', response), response);
  }
});
