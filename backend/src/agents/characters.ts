/**
 * The characters an agent can look like: art in the client's
 * /public/avators/<key>.png. Stored on the agent (Agent.avatar), so renaming
 * an agent keeps its character.
 */
export const CHARACTERS = [
  'mak',
  'riko',
  'lilo',
  'tuki',
  'lumi',
  'koko',
  'momo',
  'nori',
  'boki',
  'pipi',
  'tiko',
  'miko',
] as const;

export type Character = (typeof CHARACTERS)[number];

export const CHARACTER_MESSAGE = `avatar must be one of: ${CHARACTERS.join(', ')}`;
