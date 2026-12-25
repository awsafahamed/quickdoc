-- Two catalogue services shared the name "Degree certificate attestation", so customers could not
-- tell them apart. Give the UAE embassy one its own name (only if an admin has not renamed it).
UPDATE "PlatformCatalogService"
SET "name" = 'UAE embassy degree attestation'
WHERE "code" = 'uae-embassy-degree' AND "name" = 'Degree certificate attestation';

-- Agents' and shops' copies of that service follow the new name.
UPDATE "AgentService"
SET "name" = 'UAE embassy degree attestation'
WHERE "code" = 'uae-embassy-degree' AND "name" = 'Degree certificate attestation';
