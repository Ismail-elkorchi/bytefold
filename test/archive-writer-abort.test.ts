import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createArchiveWriter,
  type ArchiveWriterFormat
} from '@ismail-elkorchi/bytefold';

const formats = [
  'zip',
  'tar',
  'tgz',
  'tar.gz',
  'tar.zst',
  'tar.br'
] as const satisfies readonly ArchiveWriterFormat[];

for (const format of formats) {
  test(`createArchiveWriter aborts ${format} after a source failure without finalizing`, async () => {
    const events = createWritableEvents();
    const writer = createArchiveWriter(format, events.writable);
    const sourceError = new Error(`source failed for ${format}`);

    await assert.rejects(
      () => writer.add('partial.txt', createFailingSource(sourceError)),
      (error: unknown) => error === sourceError
    );

    await writer.abort(sourceError);
    await writer.abort(new Error('second abort'));
    await writer.close();

    assert.deepEqual(events.abortReasons, [sourceError]);
    assert.equal(events.closeCount, 0);
    assert.equal(events.writable.locked, false);
    await assert.rejects(() =>
      writer.add('after-abort.txt', new Uint8Array([5]))
    );
  });
}

test('a layered writer can abort before lazy initialization', async () => {
  const events = createWritableEvents();
  const writer = createArchiveWriter('tar.gz', events.writable);
  const reason = new Error('cancel before add');

  await writer.abort(reason);

  assert.deepEqual(events.abortReasons, [reason]);
  assert.equal(events.closeCount, 0);
  assert.equal(events.writeCount, 0);
  assert.equal(events.writable.locked, false);
});

test('abort after close does not replace successful finalization', async () => {
  const events = createWritableEvents();
  const writer = createArchiveWriter('zip', events.writable);

  await writer.add('complete.txt', new Uint8Array([1]));
  await writer.close();
  await writer.abort(new Error('too late'));

  assert.deepEqual(events.abortReasons, []);
  assert.equal(events.closeCount, 1);
  assert.equal(events.writable.locked, false);
});

function createWritableEvents(): {
  writable: WritableStream<Uint8Array>;
  abortReasons: unknown[];
  readonly closeCount: number;
  readonly writeCount: number;
} {
  const abortReasons: unknown[] = [];
  let closeCount = 0;
  let writeCount = 0;
  const writable = new WritableStream<Uint8Array>({
    write() {
      writeCount += 1;
    },
    close() {
      closeCount += 1;
    },
    abort(reason) {
      abortReasons.push(reason);
    }
  });
  return {
    writable,
    abortReasons,
    get closeCount() {
      return closeCount;
    },
    get writeCount() {
      return writeCount;
    }
  };
}

function createFailingSource(error: Error): ReadableStream<Uint8Array> {
  let didWrite = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!didWrite) {
        didWrite = true;
        controller.enqueue(new Uint8Array([1, 2, 3]));
        return;
      }
      controller.error(error);
    }
  });
}
