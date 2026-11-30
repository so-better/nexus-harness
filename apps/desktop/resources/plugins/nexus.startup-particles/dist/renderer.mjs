/**
 * 启动动画：大量粒子从四周汇聚成字标、短暂辉光停留后向四周弥散。
 * 全部颜色取自 --nh-* 语义变量（画布用其解析后的值），随深浅主题自动适配。
 */
export function activate(ctx) {
  return ctx.startup.register('particles', (element, _ctx, finish) => {
    const root = document.createElement('div');
    root.style.cssText = [
      'position:absolute',
      'inset:0',
      'overflow:hidden',
      'background:var(--nh-color-bg-base)',
      'color:var(--nh-color-text-primary)',
      'pointer-events:none'
    ].join(';');

    const glow = document.createElement('div');
    glow.style.cssText = [
      'position:absolute',
      'left:50%',
      'top:50%',
      'width:min(440px, 66vw)',
      'height:min(440px, 66vw)',
      'margin-left:min(-220px, -33vw)',
      'margin-top:min(-220px, -33vw)',
      'border-radius:50%',
      'background:radial-gradient(circle, color-mix(in srgb, var(--nh-color-accent) 30%, transparent), transparent 64%)',
      'filter:blur(24px)',
      'opacity:0',
      'transform:scale(0.7)',
      'will-change:opacity,transform'
    ].join(';');

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    const context = canvas.getContext('2d');

    root.append(glow, canvas);
    element.appendChild(root);

    const width = element.clientWidth || window.innerWidth;
    const height = element.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);

    // 用隐藏元素取出字标的实际字体与字号，供画布采样使用（CSS 变量在画布中不可用）。
    const probe = document.createElement('span');
    probe.textContent = 'Nexus';
    probe.style.cssText = [
      'position:absolute',
      'visibility:hidden',
      'white-space:nowrap',
      'font:600 clamp(36px, 5vw, 58px)/1 var(--nh-font-sans)'
    ].join(';');
    root.appendChild(probe);
    const probeStyle = getComputedStyle(probe);
    const fontFamily = probeStyle.fontFamily;
    const fontSize = parseFloat(probeStyle.fontSize) || 48;
    probe.remove();

    const accent =
      getComputedStyle(document.documentElement).getPropertyValue('--nh-color-accent').trim() ||
      '#3b82f6';

    // 把字标画到离屏画布，按像素采样得到粒子目标点。
    const offscreen = document.createElement('canvas');
    const offContext = offscreen.getContext('2d');

    // 画布不可用时退回直接显示字标，避免空白启动。
    if (!context || !offContext) {
      const fallback = document.createElement('div');
      fallback.textContent = 'Nexus';
      fallback.style.cssText = [
        'position:absolute',
        'left:50%',
        'top:50%',
        'transform:translate(-50%, -50%)',
        'font:600 clamp(36px, 5vw, 58px)/1 var(--nh-font-sans)',
        'letter-spacing:-0.045em',
        'color:var(--nh-color-text-primary)'
      ].join(';');
      root.appendChild(fallback);
      glow.style.opacity = '0.3';
      glow.style.transform = 'scale(1)';
      const timer = setTimeout(finish, 900);
      return () => {
        clearTimeout(timer);
        root.remove();
      };
    }

    const font = `600 ${fontSize}px ${fontFamily}`;
    offContext.font = font;
    const textWidth = Math.ceil(offContext.measureText('Nexus').width) + 8;
    const textHeight = Math.ceil(fontSize * 1.4);
    offscreen.width = textWidth;
    offscreen.height = textHeight;
    offContext.font = font;
    offContext.textAlign = 'center';
    offContext.textBaseline = 'middle';
    offContext.fillStyle = '#ffffff';
    offContext.fillText('Nexus', textWidth / 2, textHeight / 2);

    const pixels = offContext.getImageData(0, 0, textWidth, textHeight).data;
    const targets = [];
    const sampleStep = 2;
    for (let y = 0; y < textHeight; y += sampleStep) {
      for (let x = 0; x < textWidth; x += sampleStep) {
        if (pixels[(y * textWidth + x) * 4 + 3] > 128) {
          targets.push({
            x: x - textWidth / 2 + width / 2,
            y: y - textHeight / 2 + height / 2
          });
        }
      }
    }

    const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
    const easeOutCubic = (value) => 1 - Math.pow(1 - value, 3);
    const radius = Math.max(width, height);

    const particles = targets.map((target) => {
      const angle = Math.random() * Math.PI * 2;
      const distance = radius * (0.55 + Math.random() * 0.5);
      return {
        tx: target.x,
        ty: target.y,
        sx: width / 2 + Math.cos(angle) * distance,
        sy: height / 2 + Math.sin(angle) * distance,
        delay: Math.random() * 520,
        duration: 820 + Math.random() * 660,
        size: 0.8 + Math.random() * 0.8,
        phase: Math.random() * Math.PI * 2,
        driftX: Math.cos(angle) * 42,
        driftY: Math.sin(angle) * 42 - 18
      };
    });

    const media = window.matchMedia('(prefers-reduced-motion: reduce)');

    const drawStatic = () => {
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = accent;
      context.globalAlpha = 1;
      particles.forEach((particle) => {
        context.beginPath();
        context.arc(particle.tx, particle.ty, particle.size, 0, Math.PI * 2);
        context.fill();
      });
    };

    if (media.matches) {
      drawStatic();
      glow.style.opacity = '0.3';
      glow.style.transform = 'scale(1)';
      const timer = setTimeout(finish, 700);
      return () => {
        clearTimeout(timer);
        root.remove();
      };
    }

    // 时间线：约 2s 汇聚成形，停留约 1.4s 供看清字标，再弥散。
    const total = 4600;
    const dissipateAt = 3450;
    const start = performance.now();
    let frame;
    const render = (now) => {
      if (!context) return;
      const time = now - start;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      particles.forEach((particle) => {
        const local = clamp((time - particle.delay) / particle.duration, 0, 1);
        const eased = easeOutCubic(local);
        let x = particle.sx + (particle.tx - particle.sx) * eased;
        let y = particle.sy + (particle.ty - particle.sy) * eased;
        // 用 source-over 常规叠加，避免密集粒子加法过曝；泛光交给 DOM 辉光层。
        let alpha = 0.28 + 0.72 * eased;

        // 汇聚完成后停留并轻微呼吸，字标保持清晰可读（偏移控制在亚像素级）。
        if (local >= 1 && time < dissipateAt) {
          x += Math.sin(time * 0.004 + particle.phase) * 0.4;
          y += Math.cos(time * 0.005 + particle.phase) * 0.4;
          alpha = 0.9 + 0.1 * Math.sin(time * 0.006 + particle.phase);
        }

        // 弥散阶段：沿各自方向散开并淡出。
        if (time >= dissipateAt) {
          const spread = clamp((time - dissipateAt) / (total - dissipateAt), 0, 1);
          x += particle.driftX * spread * 3;
          y += particle.driftY * spread * 3;
          alpha *= 1 - spread;
          if (alpha <= 0.01) return;
        }

        context.globalAlpha = alpha;
        context.fillStyle = accent;
        context.beginPath();
        context.arc(x, y, particle.size, 0, Math.PI * 2);
        context.fill();
      });

      context.globalAlpha = 1;
      if (time < total) frame = requestAnimationFrame(render);
    };

    const animations = [
      root.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 240,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'both'
      }),
      glow.animate(
        [
          { opacity: 0, transform: 'scale(0.7)' },
          { opacity: 0.68, offset: 0.52, transform: 'scale(1.14)' },
          { opacity: 0.3, offset: 0.82, transform: 'scale(1.2)' },
          { opacity: 0, transform: 'scale(1.32)' }
        ],
        { duration: total, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'both' }
      ),
      root.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 560,
        delay: 4060,
        easing: 'cubic-bezier(0.2, 0, 0, 1)',
        fill: 'forwards'
      })
    ];

    frame = requestAnimationFrame(render);
    const timer = setTimeout(finish, 4720);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      clearTimeout(timer);
      animations.forEach((animation) => animation.cancel());
      root.remove();
    };
  });
}
