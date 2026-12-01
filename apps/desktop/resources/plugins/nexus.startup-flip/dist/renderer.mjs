/**
 * 启动动画：逐字 3D 翻牌升起、光刃扫过、火花迸发与辉光脉冲，收尾翻拢淡出。
 * 全部颜色取自 --nh-* 语义变量，随深浅主题自动适配，并尊重减少动效偏好。
 */
export function activate(ctx) {
  return ctx.startup.register('flip', (element, _ctx, finish) => {
    const TEXT = 'Nexus';
    const letters = TEXT.split('');

    const root = document.createElement('div');
    root.style.cssText = [
      'position:absolute',
      'inset:0',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'overflow:hidden',
      'background:radial-gradient(ellipse at 50% 46%, color-mix(in srgb, var(--nh-color-accent) 10%, transparent), transparent 60%), var(--nh-color-bg-base)',
      'color:var(--nh-color-text-primary)',
      'pointer-events:none'
    ].join(';');

    const glow = document.createElement('div');
    glow.style.cssText = [
      'position:absolute',
      'left:50%',
      'top:50%',
      'width:min(460px, 66vw)',
      'height:min(460px, 66vw)',
      'border-radius:50%',
      'background:radial-gradient(circle, color-mix(in srgb, var(--nh-color-accent) 32%, transparent), transparent 64%)',
      'filter:blur(28px)',
      'opacity:0',
      'transform:translate(-50%, -50%) scale(0.7)',
      'will-change:opacity,transform'
    ].join(';');

    // 逐字舞台：每个字母是一块可绕底边翻转的牌
    const stage = document.createElement('div');
    stage.style.cssText = [
      'position:relative',
      'display:flex',
      'align-items:flex-end',
      'justify-content:center',
      'font:600 clamp(36px, 5vw, 58px)/1 var(--nh-font-sans)',
      'letter-spacing:-0.045em',
      'perspective:900px'
    ].join(';');

    const tiles = letters.map(() => {
      const span = document.createElement('span');
      span.style.cssText = [
        'display:inline-block',
        'transform-origin:center bottom',
        'backface-visibility:hidden',
        'transform:rotateX(92deg)',
        'opacity:0',
        'text-shadow:0 0 26px color-mix(in srgb, var(--nh-color-accent) 34%, transparent)',
        'will-change:transform,opacity'
      ].join(';');
      return span;
    });
    letters.forEach((character, index) => {
      tiles[index].textContent = character;
      stage.appendChild(tiles[index]);
    });

    // 字母升起时的地平光缝
    const seam = document.createElement('div');
    seam.style.cssText = [
      'position:absolute',
      'left:6%',
      'right:6%',
      'bottom:-6px',
      'height:1px',
      'background:linear-gradient(90deg, transparent, var(--nh-color-accent), transparent)',
      'transform:scaleX(0)',
      'will-change:transform,opacity'
    ].join(';');
    stage.appendChild(seam);

    // 火花层
    const sparkLayer = document.createElement('div');
    sparkLayer.style.cssText = 'position:absolute;inset:0';
    const sparks = Array.from({ length: 20 }, () => {
      const spark = document.createElement('div');
      spark.style.cssText = [
        'position:absolute',
        'left:50%',
        'top:50%',
        'width:4px',
        'height:4px',
        'margin:-2px 0 0 -2px',
        'border-radius:50%',
        'background:var(--nh-color-accent)',
        'box-shadow:0 0 12px color-mix(in srgb, var(--nh-color-accent) 70%, transparent)',
        'opacity:0',
        'will-change:transform,opacity'
      ].join(';');
      sparkLayer.appendChild(spark);
      return spark;
    });

    const sheen = document.createElement('div');
    sheen.style.cssText = [
      'position:absolute',
      'top:0',
      'bottom:0',
      'left:-20%',
      'width:16%',
      'background:linear-gradient(90deg, transparent, color-mix(in srgb, var(--nh-color-accent) 46%, transparent), transparent)',
      'opacity:0',
      'will-change:transform,opacity'
    ].join(';');

    root.append(glow, stage, sparkLayer, sheen);
    element.appendChild(root);

    const media = window.matchMedia('(prefers-reduced-motion: reduce)');

    if (media.matches) {
      tiles.forEach((tile) => {
        tile.style.transform = 'rotateX(0deg)';
        tile.style.opacity = '1';
      });
      seam.style.transform = 'scaleX(1)';
      glow.style.opacity = '0.3';
      glow.style.transform = 'translate(-50%, -50%) scale(1)';
      sparkLayer.style.opacity = '0';
      sheen.style.opacity = '0';
      const timer = setTimeout(finish, 750);
      return () => {
        clearTimeout(timer);
        root.remove();
      };
    }

    const openEasing = 'cubic-bezier(0.2, 0, 0, 1)';
    const settleEasing = 'cubic-bezier(0.16, 1, 0.3, 1)';
    const animations = [
      root.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 220,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'both'
      }),
      glow.animate(
        [
          { opacity: 0, transform: 'translate(-50%, -50%) scale(0.7)' },
          { opacity: 0.7, offset: 0.5, transform: 'translate(-50%, -50%) scale(1.14)' },
          { opacity: 0.3, transform: 'translate(-50%, -50%) scale(1.34)' }
        ],
        { duration: 1500, delay: 260, easing: settleEasing, fill: 'both' }
      ),
      seam.animate(
        [
          { transform: 'scaleX(0)', opacity: 0 },
          { transform: 'scaleX(1)', opacity: 0.9, offset: 0.4 },
          { transform: 'scaleX(1)', opacity: 0 }
        ],
        { duration: 1200, delay: 260, easing: settleEasing, fill: 'both' }
      ),
      // 逐字翻牌：升起带轻微回弹
      ...tiles.map((tile, index) =>
        tile.animate(
          [
            { transform: 'rotateX(92deg)', opacity: 0 },
            { transform: 'rotateX(-8deg)', opacity: 1, offset: 0.72 },
            { transform: 'rotateX(0deg)', opacity: 1 }
          ],
          { duration: 560, delay: 280 + index * 72, easing: openEasing, fill: 'both' }
        )
      ),
      sheen.animate(
        [
          { transform: 'translate3d(-40%,0,0)', opacity: 0 },
          { transform: 'translate3d(360%,0,0)', opacity: 0.6, offset: 0.5 },
          { transform: 'translate3d(760%,0,0)', opacity: 0 }
        ],
        { duration: 780, delay: 900, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' }
      ),
      // 火花迸发
      ...sparks.map((spark, index) => {
        const angle = Math.random() * Math.PI * 2;
        const distance = 70 + Math.random() * 110;
        const dx = Math.cos(angle) * distance;
        const dy = Math.sin(angle) * distance - 20;
        return spark.animate(
          [
            { transform: 'translate(0,0) scale(0.4)', opacity: 0 },
            { transform: `translate(${dx * 0.45}px, ${dy * 0.45}px) scale(1)`, opacity: 0.9, offset: 0.3 },
            { transform: `translate(${dx}px, ${dy}px) scale(0.2)`, opacity: 0 }
          ],
          { duration: 660, delay: 640 + index * 12, easing: 'cubic-bezier(0.2, 0.6, 0.2, 1)', fill: 'both' }
        );
      }),
      // 收尾：逐字翻拢
      ...tiles.map((tile, index) =>
        tile.animate([{ transform: 'rotateX(0deg)', opacity: 1 }, { transform: 'rotateX(92deg)', opacity: 0 }], {
          duration: 320,
          delay: 2080 + index * 40,
          easing: 'cubic-bezier(0.6, 0, 0.9, 0.4)',
          fill: 'both'
        })
      ),
      seam.animate([{ transform: 'scaleX(1)', opacity: 0.6 }, { transform: 'scaleX(0)', opacity: 0 }], {
        duration: 320,
        delay: 2080,
        easing: 'cubic-bezier(0.6, 0, 0.9, 0.4)',
        fill: 'both'
      }),
      root.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 460,
        delay: 2520,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'forwards'
      })
    ];

    const timer = setTimeout(finish, 3020);
    return () => {
      clearTimeout(timer);
      animations.forEach((animation) => animation.cancel());
      root.remove();
    };
  });
}
