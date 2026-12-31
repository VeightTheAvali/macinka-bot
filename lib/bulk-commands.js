// Collects individual guild.commands.create() calls during startup and flushes
// them in a single guild.commands.set() bulk PUT request.
// Discord limits POST /commands to 200/day per guild, which ~60 commands hits after
// 3-4 restarts; bulk PUT does not count toward that daily create limit.
export function createBulkCommandRegistrar(guild) {
  const originalCreate = guild.commands.create.bind(guild.commands);
  const commands = new Map();
  let active = true;

  guild.commands.create = async data => {
    if (!active) return originalCreate(data);
    if (data?.name) commands.set(data.name, data);
    return data;
  };

  async function flush() {
    if (!active) return 0;
    active = false;
    guild.commands.create = originalCreate;
    const list = [...commands.values()];
    if (list.length === 0) return 0;
    await guild.commands.set(list);
    console.log(`Registered ${list.length} slash commands in bulk.`);
    return list.length;
  }

  return { flush, count: () => commands.size };
}
