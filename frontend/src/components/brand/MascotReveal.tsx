import { BRAND } from '../../brand';

/**
 * "Crown Reveal" (first visit intro): CSS only, the real logo art, only transform, opacity, filter and clip-path animate.
 * Every element rests in its final state and the keyframes only hold earlier states (fill backwards), so `done`
 * (skip, reduced motion) just switches the animations off and the final frame is there.
 *   0.00  theme ink with a soft accent light and a violet halo; the mascot rises out of a blur
 *   0.95  a light sweep crosses the mascot and a lens streak fires; a glint sparks on the crown
 *   1.15  the wordmark wipes in left to right
 *   1.65  a hairline draws under it and the subtitle settles from wide tracking
 */
export const MASCOT_REVEAL_CSS = `
.mr{position:absolute;inset:0;overflow:hidden;background:var(--px-ink)}
.mr-light{position:absolute;inset:0;background:
 radial-gradient(circle at 50% 40%,rgb(var(--px-acc-rgb) / .16),rgb(var(--px-acc-rgb) / 0) 42vmin),
 radial-gradient(ellipse 70% 60% at 50% 45%,rgb(var(--px-surface-2-rgb) / .9),rgb(var(--px-ink-rgb) / 0) 75%);animation:mr-fade 1.2s ease-out both}
.mr-vig{position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse 80% 75% at 50% 48%,rgba(0,0,0,0) 40%,rgba(0,0,0,.6) 85%,rgba(0,0,0,.85) 100%)}
.mr-cam{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 20px;animation:mr-push 3.4s linear both}
.mr-m{position:relative;width:clamp(140px,30vmin,250px);aspect-ratio:1;animation:mr-rise 1.05s cubic-bezier(.16,1,.3,1) .1s both}
.mr-halo{position:absolute;inset:-28%;border-radius:50%;background:radial-gradient(closest-side,rgb(var(--px-violet-rgb) / .34),rgb(var(--px-violet-rgb) / .1) 55%,rgb(var(--px-violet-rgb) / 0));animation:mr-halo 1.6s ease-out .2s both}
.mr-img{position:relative;display:block;width:100%;height:100%;object-fit:contain;filter:drop-shadow(0 14px 30px rgba(0,0,0,.55))}
.mr-sweep{position:absolute;inset:0;-webkit-mask:url(${BRAND.mascotLarge}) center/contain no-repeat;mask:url(${BRAND.mascotLarge}) center/contain no-repeat;overflow:hidden;pointer-events:none}
.mr-sweep i{position:absolute;top:-20%;bottom:-20%;left:0;width:34%;background:linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,.75),rgba(255,255,255,0));transform:translateX(-160%) skewX(-22deg);opacity:0;animation:mr-sweep .8s cubic-bezier(.45,0,.25,1) .95s both}
.mr-star{position:absolute;left:50%;top:1.5%;width:16%;aspect-ratio:1;margin-left:-8%;opacity:0;animation:mr-star 1s ease-in-out 1.05s both}
.mr-star svg{display:block;width:100%;height:100%}
.mr-streak{position:absolute;left:50%;top:calc(50% - clamp(40px,9vmin,80px));width:72vw;height:0;pointer-events:none;opacity:0;transform:translate(-50%,0) scaleX(.15);animation:mr-streak .8s cubic-bezier(.2,.7,.2,1) 1s both}
.mr-streak i{position:absolute;left:0;right:0;top:-1px;height:2px;background:linear-gradient(90deg,rgb(var(--px-acc-hi-rgb) / 0),rgb(var(--px-acc-hi-rgb) / .75) 25%,#fff 50%,rgb(var(--px-acc-hi-rgb) / .75) 75%,rgb(var(--px-acc-hi-rgb) / 0))}
.mr-streak u{position:absolute;left:10%;right:10%;top:-14px;height:28px;background:radial-gradient(ellipse 50% 50% at 50% 50%,rgb(var(--px-acc-hi-rgb) / .45),rgb(var(--px-acc-hi-rgb) / 0) 70%);filter:blur(8px);text-decoration:none}
.mr-wm{display:block;margin-top:clamp(10px,2vmin,18px);width:clamp(230px,46vmin,440px);height:auto;animation:mr-wipe .85s cubic-bezier(.3,.6,.2,1) 1.15s both}
.mr-line{width:clamp(140px,30vmin,240px);height:1px;margin-top:clamp(14px,2.4vmin,22px);background:linear-gradient(90deg,rgb(var(--px-acc-hi-rgb) / 0),rgb(var(--px-acc-hi-rgb) / .8) 50%,rgb(var(--px-acc-hi-rgb) / 0));animation:mr-line 1s cubic-bezier(.16,1,.3,1) 1.6s both}
.mr-sub{margin-top:clamp(12px,2vmin,18px);max-width:min(92vw,640px);text-align:center;font-size:clamp(11px,1.7vmin,14px);letter-spacing:.3em;padding-left:.3em;animation:mr-sub 1s cubic-bezier(.16,1,.3,1) 1.75s both}
@keyframes mr-fade{from{opacity:0}to{opacity:1}}
@keyframes mr-push{from{transform:scale(1)}to{transform:scale(1.025)}}
@keyframes mr-rise{from{opacity:0;transform:translateY(18px) scale(.84);filter:blur(10px)}to{opacity:1;transform:none;filter:blur(0)}}
@keyframes mr-halo{0%{opacity:0;transform:scale(.6)}45%{opacity:1;transform:scale(1.06)}100%{opacity:.75;transform:scale(1)}}
@keyframes mr-sweep{0%{opacity:0;transform:translateX(-160%) skewX(-22deg)}20%,75%{opacity:.9}100%{opacity:0;transform:translateX(330%) skewX(-22deg)}}
@keyframes mr-star{0%{opacity:0;transform:scale(.2) rotate(0)}40%{opacity:1;transform:scale(1) rotate(45deg)}100%{opacity:0;transform:scale(.3) rotate(90deg)}}
@keyframes mr-streak{0%{opacity:0;transform:translate(-50%,0) scaleX(.15)}16%{opacity:1;transform:translate(-50%,0) scaleX(1)}100%{opacity:0;transform:translate(-50%,0) scaleX(1.08)}}
@keyframes mr-wipe{from{clip-path:inset(0 100% 0 0);filter:blur(4px);transform:translateY(4px)}to{clip-path:inset(0 0 0 0);filter:blur(0);transform:none}}
@keyframes mr-line{from{transform:scaleX(0);opacity:0}30%{opacity:1}to{transform:scaleX(1);opacity:1}}
@keyframes mr-sub{from{opacity:0;letter-spacing:.5em;transform:translateY(4px)}to{opacity:.88;letter-spacing:.3em;transform:none}}
.mr-done,.mr-done *{animation:none!important}
.mr-done .mr-star,.mr-done .mr-streak,.mr-done .mr-sweep i{opacity:0}
.mr-done .mr-halo{opacity:.75}
@media (prefers-reduced-motion: reduce){.mr,.mr *{animation:none!important}.mr .mr-star,.mr .mr-streak,.mr .mr-sweep i{opacity:0}.mr .mr-halo{opacity:.75}}
`;

export default function MascotReveal({ done }: { done?: boolean }) {
  return (
    <div className={`mr ${done ? 'mr-done' : ''}`} aria-hidden>
      <style>{MASCOT_REVEAL_CSS}</style>
      <div className="mr-light" />
      <div className="mr-streak"><u /><i /></div>
      <div className="mr-cam">
        <div className="mr-m">
          <div className="mr-halo" />
          <img className="mr-img" src={BRAND.mascotLarge} alt="" width={250} height={250} draggable={false} />
          <div className="mr-sweep"><i /></div>
          <div className="mr-star"><svg viewBox="-5 -5 10 10"><path d="M0 -4.5Q.5 -.5 4.5 0Q.5 .5 0 4.5Q-.5 .5 -4.5 0Q-.5 -.5 0 -4.5Z" fill="#FFF6D6" /></svg></div>
        </div>
        <img className="mr-wm" src={BRAND.wordmarkLarge} alt="" width={440} height={91} draggable={false} />
        <div className="mr-line" />
        <span className="px-subtitle mr-sub">{BRAND.subtitle}</span>
      </div>
      <div className="mr-vig" />
    </div>
  );
}
