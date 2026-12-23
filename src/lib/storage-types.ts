import type { StorageType } from '@/types';

export const STORAGE_TYPES: Record<StorageType, string> = {
    'cloud-sql-postgres': 'Cloud SQL · PostgreSQL',
    'cloud-sql-mysql': 'Cloud SQL · MySQL',
    alloydb: 'AlloyDB',
    firestore: 'Firestore',
    'memorystore-redis': 'Redis',
    supabase: 'Supabase',
    'mongodb-atlas': 'MongoDB Atlas',
    planetscale: 'PlanetScale',
    neon: 'Neon',
    'cloud-spanner': 'Cloud Spanner',
    bigquery: 'BigQuery',
    generic: 'Other database',
};

export const storageTypeName = (type: string) => STORAGE_TYPES[type as StorageType] || type;
