export const PHOTO_QUEST_PROMPTS = [
  {
    id: 'natural-pattern',
    title: 'Find a pattern in nature',
    instruction: 'Capture leaf veins, bark, ripples, or another natural pattern. Leave everything where you found it.'
  },
  {
    id: 'trail-color',
    title: 'Spot a bright trail color',
    instruction: 'Photograph a vivid color along your route without picking or disturbing anything.'
  },
  {
    id: 'light-and-shadow',
    title: 'Frame light and shadow',
    instruction: 'Find an interesting patch of sunlight or shadow from a safe, public path.'
  },
  {
    id: 'tiny-detail',
    title: 'Notice a tiny detail',
    instruction: 'Take a close-up of a safe trail-side texture or detail; do not step off-trail to reach it.'
  },
  {
    id: 'natural-shape',
    title: 'Find a shape in nature',
    instruction: 'Look for a natural shape that resembles a letter or simple object. Do not pick anything.'
  }
];

export function getDailyPhotoQuest(teamId, date = new Date()) {
  const day = date.toISOString().slice(0, 10);
  const seed = `${teamId}:${day}`;
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619) >>> 0;
  }
  const prompt = PHOTO_QUEST_PROMPTS[hash % PHOTO_QUEST_PROMPTS.length];
  return { ...prompt, promptId: prompt.id, day };
}
