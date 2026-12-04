export type SceneCharacterRoleMap = Record<string, string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export function parseSceneCharacterRoles(
  value: unknown,
  characterNames: string[] = []
): SceneCharacterRoleMap {
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
        .map(([name, role]) => [name.trim(), role])
        .filter(([name]) => Boolean(name))
    );
  }

  if (typeof value !== 'string' || !value.trim()) return {};
  const raw = value.trim();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isRecord(parsed)) return parseSceneCharacterRoles(parsed, characterNames);
  } catch {
    // Older outlines stored roles as "Character: role; Character: role".
  }

  const roles: SceneCharacterRoleMap = {};
  for (const entry of raw.split(/[;\n]+/)) {
    const separator = entry.indexOf(':');
    if (separator <= 0) continue;
    const name = entry.slice(0, separator).trim();
    const role = entry.slice(separator + 1).trim();
    if (name && role) roles[name] = role;
  }
  if (Object.keys(roles).length === 0 && characterNames.length > 0) {
    roles[characterNames[0]] = raw;
  }
  return roles;
}

export function normalizeSceneCharacterRoles(
  value: unknown,
  characterNames: string[]
): SceneCharacterRoleMap {
  const parsed = parseSceneCharacterRoles(value, characterNames);
  const normalized: SceneCharacterRoleMap = {};
  const seen = new Set<string>();
  for (const name of characterNames) {
    const trimmed = name.trim();
    const key = trimmed.toLocaleLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    const existingName = Object.keys(parsed).find(
      (candidate) => candidate.trim().toLocaleLowerCase() === key
    );
    normalized[trimmed] = existingName ? parsed[existingName] : '';
  }
  return normalized;
}

export function serializeSceneCharacterRoles(
  value: unknown,
  characterNames: string[]
): string {
  const roles = normalizeSceneCharacterRoles(value, characterNames);
  return JSON.stringify(
    Object.fromEntries(Object.entries(roles).map(([name, role]) => [name, role.trim()]))
  );
}

export function formatSceneCharacterRoles(value: unknown, characterNames: string[] = []): string {
  const roles =
    characterNames.length > 0
      ? normalizeSceneCharacterRoles(value, characterNames)
      : parseSceneCharacterRoles(value);
  return Object.entries(roles)
    .filter(([, role]) => role.trim())
    .map(([name, role]) => `${name}: ${role.trim()}`)
    .join('; ');
}
