// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { generateImage, exportBasePlate, cleanRgbaLayer } from './layer_pipeline.mjs';

test('Sunburst scene and referenced foreground round trip', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'sunburst-'));
  const original = process.env.OPENAI_API_KEY;
  t.after(async () => {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
    await rm(dir, { recursive: true, force: true });
  });
  const scene = path.join(dir, 'scene.png');
  const layer = path.join(dir, 'layer.png');
  const png = async (background) => sharp({
    create: { width: 160, height: 90, channels: 4, background },
  }).png().toBuffer();
  const base = await png('red');
  const foreground = await sharp(await png('transparent'))
    .composite([{ input: base, left: 80, top: 0 }]).png().toBuffer();
  let payload = base;
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: [{ b64_json: payload.toString('base64') }] }));
  delete process.env.OPENAI_API_KEY;
  await assert.rejects(generateImage('scene', scene), /OPENAI_API_KEY/);
  assert.equal(fetchMock.mock.callCount(), 0);
  process.env.OPENAI_API_KEY = 'test-key';
  await generateImage('scene', scene, [], { background: 'opaque' });
  const [url, req] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, 'https://api.openai.com/v1/images/generations');
  assert.equal(req.headers.Authorization, 'Bearer test-key');
  assert.deepEqual(JSON.parse(req.body), {
    model: 'gpt-image-2.6-sunburst', prompt: 'scene', size: '3840x2160',
    output_format: 'png', background: 'opaque', complexity: 'high',
  });
  await exportBasePlate(scene, scene + '.webp');
  assert.equal((await sharp(scene + '.webp').metadata()).width, 3840);
  const options = { background: 'transparent' };
  await assert.rejects(generateImage('tree', layer, [scene], options), /transparent pixels/);
  payload = foreground;
  await generateImage('tree', layer, [scene, scene + '.webp'], options);
  const [editUrl, edit] = fetchMock.mock.calls[2].arguments;
  assert.equal(editUrl, 'https://api.openai.com/v1/images/edits');
  assert.equal(edit.body.get('model'), 'gpt-image-2.6-sunburst');
  assert.equal(edit.body.get('background'), 'transparent');
  assert.deepEqual(edit.body.getAll('image[]').map(f => f.type), ['image/png', 'image/webp']);
  await cleanRgbaLayer(layer, layer + '.webp');
  assert.equal((await sharp(layer + '.webp').metadata()).hasAlpha, true);
});
