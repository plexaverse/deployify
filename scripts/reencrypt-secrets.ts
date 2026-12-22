/**
 * Writes every stored secret again with the current ENCRYPTION_KEY.
 *
 *   npx tsx scripts/reencrypt-secrets.ts            counts what would change
 *   npx tsx scripts/reencrypt-secrets.ts --apply    does it
 *
 * Needs the same ENCRYPTION_KEY, ENCRYPTION_KEY_PREVIOUS and JWT_SECRET as the running service,
 * and makes no change to a project when one of its values cannot be read. It can be run again at
 * any time. Take a Firestore export first.
 *
 * How to change the keys without losing anything:
 *   1. Set ENCRYPTION_KEY to a new random value. Old values are still read with JWT_SECRET.
 *   2. Run this script with --apply, then once more without it: it must report 0.
 *   3. Now JWT_SECRET can be changed. Everyone has to sign in again.
 * To replace ENCRYPTION_KEY later, keep the old one in ENCRYPTION_KEY_PREVIOUS during step 2.
 */
import * as dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

async function main() {
    const apply = process.argv.includes('--apply');
    if (!process.env.ENCRYPTION_KEY) throw new Error('Set ENCRYPTION_KEY to the key the service uses.');

    const { getDb, Collections } = await import('../src/lib/firebase');
    const { reencrypt } = await import('../src/lib/crypto');
    const db = getDb();

    const projects = await db.collection(Collections.PROJECTS).select().get();
    let values = 0, changed = 0, failed = 0;

    for (const { ref } of projects.docs) {
        try {
            const count = await db.runTransaction(async (tx) => {
                const data = (await tx.get(ref)).data();
                if (!data) return 0;
                const update: Record<string, unknown> = {};
                let n = 0;

                const token = typeof data.githubToken === 'string' ? reencrypt(data.githubToken) : null;
                if (token) { update.githubToken = token; n++; }

                if (Array.isArray(data.envVariables)) {
                    let touched = false;
                    const envVariables = data.envVariables.map((env: { value?: unknown }) => {
                        const value = typeof env?.value === 'string' ? reencrypt(env.value) : null;
                        if (!value) return env;
                        touched = true;
                        n++;
                        return { ...env, value };
                    });
                    if (touched) update.envVariables = envVariables;
                }

                if (n > 0 && apply) tx.update(ref, update);
                return n;
            });
            if (count > 0) { changed++; values += count; }
        } catch (error) {
            failed++;
            console.error(`Project ${ref.id} was left as it is:`, error instanceof Error ? error.message : error);
        }
    }

    console.log(`${projects.size} projects checked. ${values} values in ${changed} projects ${apply ? 'written again' : 'would be written again'}. ${failed} failed.`);
    if (failed > 0) process.exitCode = 1;
}

main().catch((error) => { console.error(error); process.exit(1); });
