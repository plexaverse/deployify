/** Google Cloud regions offered for a project, with the city people know them by. */
export const REGIONS: { value: string; city: string; tier: 1 | 2 }[] = [
    { value: 'asia-south1', city: 'Mumbai', tier: 2 },
    { value: 'asia-southeast1', city: 'Singapore', tier: 1 },
    { value: 'asia-northeast1', city: 'Tokyo', tier: 1 },
    { value: 'asia-east1', city: 'Taiwan', tier: 1 },
    { value: 'europe-west1', city: 'Belgium', tier: 1 },
    { value: 'europe-west2', city: 'London', tier: 1 },
    { value: 'europe-west4', city: 'Netherlands', tier: 1 },
    { value: 'us-central1', city: 'Iowa', tier: 1 },
    { value: 'us-east1', city: 'South Carolina', tier: 1 },
    { value: 'us-east4', city: 'Northern Virginia', tier: 1 },
    { value: 'us-west1', city: 'Oregon', tier: 1 },
    { value: 'australia-southeast1', city: 'Sydney', tier: 2 },
    { value: 'southamerica-east1', city: 'São Paulo', tier: 2 },
    { value: 'me-west1', city: 'Tel Aviv', tier: 2 },
    { value: 'africa-south1', city: 'Johannesburg', tier: 2 },
];

export const cityOf = (region: string | null | undefined) => REGIONS.find((item) => item.value === region)?.city || region || '';
