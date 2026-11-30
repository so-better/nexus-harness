/**
 * 启动动画：字标以信号接入的方式出现——色差抖动、屏幕撕裂与扫描，锁定后辉光点亮，最后 CRT 收束退场。
 * 全部颜色取自 --nh-* 语义变量，随深浅主题自动适配。
 */
export function activate(ctx) {
  return ctx.startup.register('signal', (element, _ctx, finish) => {
    const root = document.createElement('div');
    root.style.cssText = [
      'position:absolute',
      'inset:0',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'overflow:hidden',
      'background:var(--nh-color-bg-base)',
      'color:var(--nh-color-text-primary)',
      'pointer-events:none'
    ].join(';');

    const grid = document.createElement('div');
    grid.style.cssText = [
      'position:absolute',
      'inset:0',
      'background-image:linear-gradient(color-mix(in srgb, var(--nh-color-text-primary) 6%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--nh-color-text-primary) 6%, transparent) 1px, transparent 1px)',
      'background-size:44px 44px',
      'mask-image:radial-gradient(ellipse at 50% 48%, black 22%, transparent 74%)',
      '-webkit-mask-image:radial-gradient(ellipse at 50% 48%, black 22%, transparent 74%)',
      'opacity:0.5'
    ].join(';');

    const glow = document.createElement('div');
    glow.style.cssText = [
      'position:absolute',
      'width:min(440px, 66vw)',
      'height:min(440px, 66vw)',
      'border-radius:50%',
      'background:radial-gradient(circle, color-mix(in srgb, var(--nh-color-accent) 34%, transparent), transparent 64%)',
      'filter:blur(26px)',
      'opacity:0',
      'transform:scale(0.6)',
      'will-change:opacity,transform'
    ].join(';');

    const stage = document.createElement('div');
    stage.style.cssText = [
      'position:relative',
      'display:inline-block',
      'transform-origin:center',
      'font:600 clamp(36px, 5vw, 58px)/1 var(--nh-font-sans)',
      'letter-spacing:-0.045em'
    ].join(';');

    const base = document.createElement('div');
    base.textContent = 'Nexus';
    base.style.cssText = [
      'position:relative',
      'z-index:3',
      'color:var(--nh-color-text-primary)',
      'text-shadow:0 0 26px color-mix(in srgb, var(--nh-color-accent) 30%, transparent)',
      'will-change:opacity'
    ].join(';');

    // 色差层：accent / danger 两通道错位，干扰阶段叠加，锁定后归零淡出。
    const chromaA = document.createElement('div');
    chromaA.textContent = 'Nexus';
    chromaA.style.cssText = [
      'position:absolute',
      'inset:0',
      'z-index:4',
      'color:var(--nh-color-accent)',
      'opacity:0',
      'will-change:transform,opacity'
    ].join(';');

    const chromaB = document.createElement('div');
    chromaB.textContent = 'Nexus';
    chromaB.style.cssText = [
      'position:absolute',
      'inset:0',
      'z-index:4',
      'color:var(--nh-color-danger)',
      'opacity:0',
      'will-change:transform,opacity'
    ].join(';');

    // 切片层：与字标同色，干扰阶段水平错位形成横条故障，锁定后归位即不可见。
    const sliceCount = 6;
    const slices = Array.from({ length: sliceCount }, (_, index) => {
      const slice = document.createElement('div');
      slice.textContent = 'Nexus';
      const top = (index * 100) / sliceCount;
      const bottom = 100 - ((index + 1) * 100) / sliceCount;
      slice.style.cssText = [
        'position:absolute',
        'inset:0',
        'z-index:5',
        'color:var(--nh-color-text-primary)',
        `clip-path:inset(${top}% 0 ${bottom}% 0)`,
        'will-change:transform'
      ].join(';');
      return slice;
    });

    stage.append(base, chromaA, chromaB, ...slices);

    // 撕裂条：整屏横向亮带，干扰阶段随机错位，模拟信号撕裂。
    const tearBars = Array.from({ length: 6 }, () => {
      const bar = document.createElement('div');
      bar.style.cssText = [
        'position:absolute',
        'left:-10%',
        'width:120%',
        'background:linear-gradient(90deg, transparent, color-mix(in srgb, var(--nh-color-accent) 20%, transparent), transparent)',
        'opacity:0',
        'will-change:transform,opacity'
      ].join(';');
      return bar;
    });
    const tearLayer = document.createElement('div');
    tearLayer.style.cssText = 'position:absolute;inset:0';
    tearBars.forEach((bar) => tearLayer.appendChild(bar));

    // 扫描头：干扰阶段自上而下扫过。
    const scanHead = document.createElement('div');
    scanHead.style.cssText = [
      'position:absolute',
      'left:0',
      'right:0',
      'top:0',
      'height:2px',
      'background:linear-gradient(90deg, transparent, color-mix(in srgb, var(--nh-color-accent) 60%, transparent), transparent)',
      'box-shadow:0 0 18px color-mix(in srgb, var(--nh-color-accent) 40%, transparent)',
      'opacity:0.6',
      'will-change:transform,opacity'
    ].join(';');

    const scanlines = document.createElement('div');
    scanlines.style.cssText = [
      'position:absolute',
      'inset:0',
      'background:repeating-linear-gradient(to bottom, transparent 0 2px, color-mix(in srgb, var(--nh-color-text-primary) 7%, transparent) 2px 3px)',
      'opacity:0.4'
    ].join(';');

    // 锁定光带：从左向右扫过字标。
    const streak = document.createElement('div');
    streak.style.cssText = [
      'position:absolute',
      'top:0',
      'bottom:0',
      'left:-20%',
      'width:16%',
      'background:linear-gradient(90deg, transparent, color-mix(in srgb, var(--nh-color-accent) 40%, transparent), transparent)',
      'opacity:0',
      'will-change:transform,opacity'
    ].join(';');

    // 锁定闪光。
    const flash = document.createElement('div');
    flash.style.cssText = [
      'position:absolute',
      'inset:0',
      'background:radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--nh-color-accent) 40%, transparent), transparent 62%)',
      'opacity:0'
    ].join(';');

    // 退场收束线。
    const collapseLine = document.createElement('div');
    collapseLine.style.cssText = [
      'position:absolute',
      'left:0',
      'right:0',
      'top:50%',
      'height:2px',
      'background:linear-gradient(90deg, transparent, var(--nh-color-accent), transparent)',
      'box-shadow:0 0 22px color-mix(in srgb, var(--nh-color-accent) 60%, transparent)',
      'transform:scaleX(0)',
      'will-change:transform,opacity'
    ].join(';');

    const vignette = document.createElement('div');
    vignette.style.cssText = [
      'position:absolute',
      'inset:0',
      'background:radial-gradient(ellipse at 50% 50%, transparent 38%, color-mix(in srgb, var(--nh-mask) 42%, transparent) 100%)'
    ].join(';');

    root.append(
      grid,
      glow,
      stage,
      tearLayer,
      scanHead,
      scanlines,
      streak,
      flash,
      collapseLine,
      vignette
    );
    element.appendChild(root);

    const media = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (media.matches) {
      glow.style.opacity = '0.28';
      glow.style.transform = 'scale(1)';
      scanHead.style.opacity = '0';
      const timer = setTimeout(finish, 700);
      return () => {
        clearTimeout(timer);
        root.remove();
      };
    }

    const random = (min, max) => min + Math.random() * (max - min);
    const easing = 'cubic-bezier(0.16, 1, 0.3, 1)';
    const animations = [];
    let offsets = {
      chromaATransform: 'none',
      chromaBTransform: 'none',
      chromaAOpacity: 0.9,
      chromaBOpacity: 0.9
    };

    // 干扰阶段：每 72ms 刷新一次色差、切片与撕裂条。
    let flicker;
    const glitch = () => {
      const dxa = random(-8, 8);
      const dya = random(-3, 3);
      const chromaATransform = `translate3d(${dxa}px, ${dya}px, 0)`;
      const chromaBTransform = `translate3d(${-dxa * 0.8}px, ${-dya * 0.8}px, 0)`;
      offsets = {
        chromaATransform,
        chromaBTransform,
        chromaAOpacity: random(0.45, 0.95),
        chromaBOpacity: random(0.4, 0.9)
      };
      base.style.opacity = String(Math.random() < 0.12 ? random(0.5, 0.8) : 1);
      chromaA.style.opacity = String(offsets.chromaAOpacity);
      chromaB.style.opacity = String(offsets.chromaBOpacity);
      chromaA.style.transform = chromaATransform;
      chromaB.style.transform = chromaBTransform;
      slices.forEach((slice) => {
        slice.style.transform = `translate3d(${random(-10, 10)}px, 0, 0)`;
      });
      tearBars.forEach((bar) => {
        bar.style.top = `${random(6, 92)}%`;
        bar.style.height = `${random(6, 18)}px`;
        bar.style.transform = `translate3d(${random(-46, 46)}px, 0, 0)`;
        bar.style.opacity = String(random(0.12, 0.42));
      });
    };

    animations.push(
      root.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 200,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'both'
      }),
      scanlines.animate([{ opacity: 0.3 }, { opacity: 0.52 }, { opacity: 0.3 }], {
        duration: 700,
        iterations: Infinity,
        easing: 'ease-in-out'
      }),
      scanHead.animate(
        [
          { transform: 'translate3d(0,-6%,0)', opacity: 0.15 },
          { transform: 'translate3d(0,540%,0)', opacity: 0.7 }
        ],
        { duration: 720, iterations: Infinity, easing: 'linear' }
      )
    );

    glitch();
    flicker = setInterval(glitch, 72);

    const lockTimer = setTimeout(() => {
      if (flicker) clearInterval(flicker);
      flicker = undefined;
      base.style.opacity = '1';

      animations.push(
        base.animate([{ opacity: 1 }], { duration: 240, easing, fill: 'both' }),
        chromaA.animate(
          [
            { transform: offsets.chromaATransform, opacity: offsets.chromaAOpacity },
            { transform: 'none', opacity: 0 }
          ],
          { duration: 440, easing, fill: 'both' }
        ),
        chromaB.animate(
          [
            { transform: offsets.chromaBTransform, opacity: offsets.chromaBOpacity },
            { transform: 'none', opacity: 0 }
          ],
          { duration: 440, easing, fill: 'both' }
        ),
        ...slices.map((slice) =>
          slice.animate([{ transform: 'none' }], { duration: 440, easing, fill: 'both' })
        ),
        ...tearBars.map((bar) =>
          bar.animate([{ opacity: 0 }], { duration: 320, easing, fill: 'both' })
        ),
        scanHead.animate([{ opacity: 0 }], { duration: 260, easing, fill: 'both' }),
        glow.animate(
          [
            { opacity: 0, transform: 'scale(0.6)' },
            { opacity: 0.72, offset: 0.5, transform: 'scale(1.14)' },
            { opacity: 0.3, transform: 'scale(1.3)' }
          ],
          { duration: 1200, easing, fill: 'both' }
        ),
        flash.animate(
          [{ opacity: 0 }, { opacity: 0.5, offset: 0.3 }, { opacity: 0 }],
          { duration: 320, easing: 'ease-out', fill: 'both' }
        ),
        streak.animate(
          [
            { transform: 'translate3d(-40%,0,0)', opacity: 0 },
            { transform: 'translate3d(360%,0,0)', opacity: 0.8, offset: 0.5 },
            { transform: 'translate3d(760%,0,0)', opacity: 0 }
          ],
          { duration: 760, delay: 80, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' }
        )
      );
    }, 1400);

    const exitTimer = setTimeout(() => {
      animations.push(
        stage.animate([{ transform: 'scaleY(1)' }, { transform: 'scaleY(0.02)' }], {
          duration: 300,
          easing: 'cubic-bezier(0.6, 0, 0.9, 0.4)',
          fill: 'both'
        }),
        collapseLine.animate(
          [
            { transform: 'scaleX(0)', opacity: 0 },
            { transform: 'scaleX(1)', opacity: 0.9, offset: 0.5 },
            { transform: 'scaleX(1)', opacity: 0 }
          ],
          { duration: 320, easing, fill: 'both' }
        ),
        root.animate([{ opacity: 1 }, { opacity: 0 }], {
          duration: 460,
          delay: 160,
          easing: 'cubic-bezier(0.2, 0, 0, 1)',
          fill: 'forwards'
        })
      );
    }, 2380);

    const timer = setTimeout(finish, 2960);
    return () => {
      if (flicker) clearInterval(flicker);
      clearTimeout(lockTimer);
      clearTimeout(exitTimer);
      clearTimeout(timer);
      animations.forEach((animation) => animation.cancel());
      root.remove();
    };
  });
}
