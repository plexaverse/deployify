import { createHmac } from 'node:crypto';
import { maskData } from '@/lib/utils/masking';
import type { StorageConfig, StorageRbacRule } from '@/types';

type Row = Record<string, unknown>;

export function rulesForRole(storage: Pick<StorageConfig, 'rbacSettings'>, role: string): StorageRbacRule[] {
    const settings = storage.rbacSettings;
    if (!settings?.enabled) return [];
    return settings.rules.filter((r) => r.enabled && (r.roles as string[]).includes(role));
}

function maskValue(value: unknown, rule: StorageRbacRule, hashKey: string): unknown {
    if (rule.maskingType === 'FULL') return '********';
    if (rule.maskingType === 'HASH') {
        // Keyed, so the value cannot be recovered by hashing a list of guesses.
        const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
        return createHmac('sha256', `data-lab:${hashKey}`).update(text).digest('hex').slice(0, 12) + '...';
    }
    return maskData(value);
}

function maskColumns(value: unknown, masks: Map<string, StorageRbacRule>, hashKey: string): unknown {
    if (Array.isArray(value)) return value.map((v) => maskColumns(v, masks, hashKey));
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, v]) => {
        const rule = masks.get(key.toLowerCase());
        return [key, rule && v !== undefined && v !== null ? maskValue(v, rule, hashKey) : maskColumns(v, masks, hashKey)];
    }));
}

/** Column names match in any letter case and at any depth, because documents nest their fields. */
export function applyRulesToRows(rows: unknown[], rules: StorageRbacRule[], hashKey: string): unknown[] {
    const filters = rules.filter((r) => r.type === 'ROW_FILTER' && r.filterCondition?.includes('=')).map((r) => {
        const [field, value] = r.filterCondition!.split('=').map((s) => s.trim());
        return { field, value: value.startsWith("'") ? value.slice(1, -1) : value };
    });
    const masks = new Map(rules.filter((r) => r.type === 'COLUMN_MASK' && r.field).map((r) => [r.field!.toLowerCase(), r]));

    return rows
        .filter((row) => filters.every(({ field, value }) => String((row as Row | null)?.[field]) === value))
        .map((row) => maskColumns(row, masks, hashKey));
}

interface DataLabResponse {
    results?: unknown;
    resultSets?: { results: unknown[]; rowCount: number }[];
    samples?: unknown;
    rowCount?: number;
    [key: string]: unknown;
}

/** Applies the rules to every place in a response that carries rows. */
export function applyAccessRules(data: DataLabResponse, rules: StorageRbacRule[], hashKey: string): DataLabResponse {
    if (rules.length === 0) return data;
    const limited = { ...data };
    if (Array.isArray(data.results)) {
        const results = applyRulesToRows(data.results, rules, hashKey);
        Object.assign(limited, { results, rowCount: results.length });
    }
    if (Array.isArray(data.resultSets)) {
        limited.resultSets = data.resultSets.map((set) => {
            const results = applyRulesToRows(set.results, rules, hashKey);
            return { ...set, results, rowCount: results.length };
        });
    }
    if (data.samples !== undefined) limited.samples = [];
    return limited;
}
