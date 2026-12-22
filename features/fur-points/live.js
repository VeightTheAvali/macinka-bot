// Edits one message again and again. Edits never overlap, so an old frame can't land after a
// newer one: a frame is skipped while the last edit is still on its way, and `finish` waits for it.
export function createLiveMessage(edit) {
  let current = null;

  function send(payload) {
    const run = Promise.resolve().then(() => edit(payload))
      .catch(error => console.error('Failed to update a live game message:', error.message))
      .finally(() => { if (current === run) current = null; });
    current = run;
    return run;
  }

  return {
    frame: payload => current ?? send(payload),
    async finish(payload) {
      await current;
      await send(payload);
    },
  };
}
