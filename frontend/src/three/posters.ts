/** Static scene images (1920w originals + 960w variants generated next to them). */
export type SceneName =
  | 'grand-final' | 'macro-top' | 'competitors' | 'ai-arena' | 'trophy' | 'workshop'
  | 'city-night' | 'abstract-rings' | 'collision' | 'control-room';

export function sceneSrcSet(s: SceneName) {
  const base = `/brand/scenes/${s}`;
  return { src: `${base}.jpg`, srcSet: `${base}-960.jpg 960w, ${base}.jpg 1920w` };
}
