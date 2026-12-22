import type { Redis } from 'ioredis';

/** Commands that only read, and cannot be made to write by an argument. */
const READ_COMMANDS = new Set([
    'get', 'mget', 'strlen', 'getrange', 'substr', 'getbit', 'bitcount', 'bitpos', 'bitfield_ro',
    'hget', 'hmget', 'hgetall', 'hkeys', 'hvals', 'hlen', 'hexists', 'hstrlen', 'hrandfield',
    'lrange', 'llen', 'lindex', 'lpos',
    'smembers', 'scard', 'sismember', 'smismember', 'srandmember', 'sinter', 'sunion', 'sdiff', 'sintercard',
    'zrange', 'zrevrange', 'zrangebyscore', 'zrevrangebyscore', 'zrangebylex', 'zrevrangebylex', 'zcard', 'zcount',
    'zlexcount', 'zscore', 'zmscore', 'zrank', 'zrevrank', 'zrandmember',
    'xrange', 'xrevrange', 'xlen', 'pfcount', 'geopos', 'geodist', 'geohash', 'geosearch', 'sort_ro',
    'keys', 'scan', 'sscan', 'hscan', 'zscan', 'exists', 'type', 'ttl', 'pttl', 'randomkey',
    'dbsize', 'info', 'ping', 'time', 'echo',
]);

export function parseRedisCommand(query: string): { command: string; args: string[] } {
    if (query.trim().startsWith('{')) {
        const { command, args = [] } = JSON.parse(query);
        if (typeof command !== 'string' || !Array.isArray(args)) throw new Error('Invalid command format');
        return { command: command.toLowerCase(), args };
    }
    const [command, ...args] = query.trim().split(' ');
    return { command: command.toLowerCase(), args };
}

/** Why this command may not run, or null. `readOnly` is for viewers and public widgets. */
export function refuseRedisCommand(redis: Pick<Redis, 'getBuiltinCommands'>, command: string, readOnly: boolean): { error: string; status: number } | null {
    // Only real commands: the client object has other methods too.
    if (!redis.getBuiltinCommands().includes(command)) {
        return { error: `Unsupported Redis command: ${command}`, status: 400 };
    }
    if (readOnly && !READ_COMMANDS.has(command)) {
        return { error: `Forbidden: ${command.toUpperCase()} can change data. Only read commands are allowed here.`, status: 403 };
    }
    return null;
}
