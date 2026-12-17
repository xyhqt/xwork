// Run on stdin inside LibreChat. Emit only the verified test PNG on stdout.
const { createHash } = require('node:crypto');
const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgUVgNAAETANig7SvyAAAAAElFTkSuQmCC', 'base64');
const hash = createHash('sha256').update(image).digest('hex');
async function probe() {
  const client = new S3Client({
    endpoint: process.env.AWS_ENDPOINT_URL, region: 'auto', forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
  const object = { Bucket: process.env.AWS_BUCKET_NAME, Key: 'xwork-backup-probe/' + hash + '.png' };
  try {
    await client.send(new PutObjectCommand({ ...object, Body: image, ContentType: 'image/png', IfNoneMatch: '*' }));
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 412) throw error;
  }
  const result = await client.send(new GetObjectCommand(object));
  const bytes = Buffer.from(await result.Body.transformToByteArray());
  if (!image.equals(bytes)) throw Error('R2 probe content mismatch');
  process.stdout.write(bytes);
}
probe().catch(error => { console.error('R2 probe failed:', error.name); process.exitCode = 1; });
