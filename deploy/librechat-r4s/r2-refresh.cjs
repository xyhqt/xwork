// Loaded only by the optional R2 overlay, after native chat authorization.
// Resolve embedded image references through the caller's canonical file rows.
const { refreshS3FileUrls } = require('@librechat/api');
const db = require('~/models');

async function refreshR2MessageResponse(userId, response) {
  const messages = Array.isArray(response) ? response
    : Array.isArray(response?.messages) ? response.messages
      : response?.messageId ? [response] : [];
  const refs = messages.flatMap(message => [
    ...(Array.isArray(message?.files) ? message.files : []),
    ...(Array.isArray(message?.attachments) ? message.attachments : []),
  ]);
  const ids = [...new Set(refs.map(file => file?.file_id).filter(id => typeof id === 'string'))];
  if (!userId || ids.length === 0) return response;
  let fresh;
  try {
    const owned = await db.getFiles({ user: userId, file_id: { $in: ids } });
    const images = owned.filter(file => file.source === 's3' && file.type?.startsWith('image/'));
    if (images.length === 0) return response;
    fresh = await refreshS3FileUrls(images, db.batchUpdateFiles);
  } catch {
    // Native authorization already scoped this response. A later history read retries signing.
    console.warn('[xwork-r2] history image refresh unavailable');
    return response;
  }
  const byId = new Map(fresh.map(file => [file.file_id, file]));
  const replace = ref => {
    const file = byId.get(ref?.file_id);
    if (!file) return ref;
    return {
      ...ref, source: file.source, filepath: file.filepath,
      storageKey: file.storageKey, storageRegion: file.storageRegion,
    };
  };
  const refreshed = messages.map(message => ({
    ...message,
    ...(Array.isArray(message.files) && { files: message.files.map(replace) }),
    ...(Array.isArray(message.attachments) && { attachments: message.attachments.map(replace) }),
  }));
  if (Array.isArray(response)) return refreshed;
  if (Array.isArray(response.messages)) return { ...response, messages: refreshed };
  return refreshed[0];
}

module.exports = { refreshR2MessageResponse };
