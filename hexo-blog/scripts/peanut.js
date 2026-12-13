'use strict';

const fs = require('fs');
const path = require('path');

const projects = {
  zzz: {
    game: '绝区零', name: '蕾米', english: 'Remielle',
    title: '大厅的光和蕾米的刘海',
    cover: 'zzz-scene-final',
    intro: '转动蕾米，观察刘海如何遮住眉眼，再切换到法线视图，看看头发和翼部的曲面方向。',
    shadow: '角色投影',
    post: '角色调色后做时序抗锯齿，最后应用全局调色表并转为 sRGB 显示。预览不叠加大厅泛光。',
    note: '刘海根据模板分成实色和混合两部分。转动镜头，观察发片怎样覆盖眼睛。打开「角色投影」可以查看 8 组网格投下的阴影。',
    source: '底色从 sRGB 纹理读取，法线和材质控制图按线性数值采样。角色和全局调色各用一张半精度查找表。'
  },
  genshin: {
    game: '原神', name: '木偶', english: 'Marionette',
    title: '木偶的眼睛与雪城的积雪',
    cover: 'genshin-snow-final',
    intro: '切到「眼部」转动视角，看齿轮和亮点怎样错开。再转动主光，观察脸上的明暗边界。',
    shadow: '局部遮蔽',
    post: '角色预览在 HDR 中做时序抗锯齿，再合成五级泛光并应用 ACES。雪城则在显示转换与边缘处理后做时序重建。',
    note: '「选角」采用 30° 垂直视野。切到「眼部」会在同一机位放大，转动视角可以看到齿轮与高光的视差。「局部遮蔽」用 15 个椭球近似身体各部位的遮挡。',
    source: '木偶的眼部材质使用 8 张专用贴图和 1 张共享白图。虹膜与前层高光各有一套采样坐标，脸部明暗边界由距离场控制。'
  },
  endfield: {
    game: '终末地', name: '洛熙', english: 'Luoxi',
    title: '竹林的反射与洛熙的后处理',
    cover: 'endfield-character-final',
    intro: '切换底色和着色视图，观察洛熙的发丝轮廓、兜帽褶皱和衣料上的明暗过渡。',
    shadow: '自阴影',
    post: '洛熙使用九级泛光，最终合成依次处理锐化、曝光、泛光叠加、暗角、调色和输出抖动。',
    note: '转动主光，观察洛熙的兜帽在头发和脸上投下的阴影。自阴影由角色网格实时生成，按采样点在纹素内的位置加权过滤。',
    source: '洛熙的身体、脸部和头发分别使用底色、控制与渐变纹理。头发还使用法线和方向细节，脸部另有区域遮罩。'
  }
};
const article = id => '/2026/09/27/' + id + '-rendering-analysis/';
const local = id => fs.existsSync(path.join(hexo.source_dir, 'peanut-data', id, 'model.json'));
const { base, version } = hexo.config.peanut_assets;
const remote = new URL(version + '/', (process.env.PUBLIC_ASSET_BASE_URL || base).replace(/\/+$/, '') + '/');
if (remote.protocol !== 'https:') throw new Error('Peanut assets require an HTTPS origin');

function button(action, label, icon) {
  return `<button type="button" data-action="${action}" aria-label="${label}" title="${label}"><i class="fa fa-${icon}" aria-hidden="true"></i></button>`;
}

function viewer(ids, home) {
  const first = ids[0];
  const assets = !process.env.PUBLIC_ASSET_BASE_URL && ids.every(local)
    ? '/peanut-data/' : remote.href;
  const copy = ids.map(id => {
    const { name, english, game, intro } = projects[id];
    return `<div data-copy="${id}" ${id === first ? '' : 'hidden'}>
      <h2 id="model-${id}">${name} <small lang="en">${english}</small></h2>
      <p>${intro}</p>
      <a class="read-analysis" href="${article(id)}#peanut">阅读${game}渲染分析 <i class="fa fa-arrow-right" aria-hidden="true"></i></a>
    </div>`;
  }).join('');
  const buttons = ids.map(id =>
    `<button type="button" data-game="${id}" data-shadow-label="${projects[id].shadow}" aria-pressed="${id === first}">${projects[id].game}</button>`
  ).join('');
  return `<div class="peanut${home ? ' showcase' : ''}" data-model="${first}" data-loading>
    ${home ? `<div class="peanut-copy">
      <div class="peanut-kicker" lang="en">Peanut &nbsp;/&nbsp; WebGL 2</div>
      <div aria-live="polite">${copy}</div>
      <div class="characters" role="group" aria-label="切换角色">${buttons}</div>
    </div>` : ''}
    <div class="stage">
      <canvas tabindex="0" data-assets="${assets}" aria-label="${projects[first].name}的三维模型" aria-describedby="peanut-help"></canvas>
      <div class="stage-actions">
        ${button('reset', '重置视角和光照', 'undo')}${button('fullscreen', '全屏查看', 'expand')}
      </div>
      <div class="viewport-tools">
        <div role="group" aria-label="取景">
          <button type="button" data-framing="full" aria-pressed="false">全身</button>
          ${ids.includes('genshin') ? '<button type="button" data-framing="roster" aria-pressed="false"' + (first === 'genshin' ? '' : ' hidden') + '>选角</button>' : ''}
          <button type="button" data-framing="portrait" aria-pressed="true">半身</button>
          <button type="button" data-framing="face" aria-pressed="false">面部</button>
          ${ids.includes('genshin') ? '<button type="button" data-framing="eyes" aria-pressed="false"' + (first === 'genshin' ? '' : ' hidden') + '>眼部</button>' : ''}
        </div>
        <div>${button('out', '缩小', 'minus')}${button('in', '放大', 'plus')}</div>
      </div>
      <div class="load-status" role="status"></div>
      <button type="button" data-action="retry" hidden>重新加载</button>
      <noscript><style>.peanut-controls,.viewport-tools,.stage-actions,.characters{display:none!important}.peanut .stage{min-height:140px}</style>请启用 JavaScript 和 WebGL 2 查看角色，文章可直接阅读。</noscript>
    </div>
    <div class="peanut-controls">
      <div class="modes" role="group" aria-label="渲染视图">
        <button type="button" data-mode="0" aria-pressed="true">着色</button>
        <button type="button" data-mode="1" aria-pressed="false">底色</button>
        <button type="button" data-mode="2" aria-pressed="false">法线</button>
      </div>
      <label class="sun" title="以模型正面为 0°，负值从左侧照入，正值从右侧照入"><i class="fa fa-sun-o" aria-hidden="true"></i> 主光方向
        <input type="range" min="-180" max="180" value="32" aria-label="主光方位角">
        <output>32°</output>
      </label>
      <div class="switches">
        <label class="ink"><input type="checkbox" name="outline" checked> 描边</label>
        <label class="ink"><input type="checkbox" name="shadows"${first === 'endfield' ? ' checked' : ''}> <span data-shadow-name>${projects[first].shadow}</span></label>
        <label class="ink" title="开关抗锯齿、调色及当前角色的合成效果"><input type="checkbox" name="postprocess" checked> 后处理</label>
      </div>
      <span id="peanut-help">拖动旋转 · 滚轮缩放<span class="sr-only">，方向键旋转，加减键缩放，Home 键重置</span></span>
    </div>
  </div>`;
}

hexo.extend.tag.register('peanut', ([id]) => {
  if (!projects[id]) throw new Error('Unknown Peanut project ' + id);
  return `<section class="peanut-section" aria-labelledby="peanut">
    <h2 id="peanut">角色实时渲染 · ${projects[id].name}</h2>
    <figure>${viewer([id], false)}
      <figcaption>${projects[id].note}
        <details><summary>查看材质输入和渲染方式</summary>
          <p>${projects[id].source}</p>
          <p>${projects[id].post}关闭「后处理」可查看直接着色结果。底色和法线视图始终跳过后处理。</p>
          <p>WebGL 2 预览采用固定姿态，主要展示直接光。视角或光照变化后重新积累抗锯齿采样，未加载场景烘焙光照或间接光。
          <a href="#${id === 'endfield' ? 'luoxi' : 'character-textures'}">查看角色材质与贴图</a></p>
        </details>
      </figcaption>
    </figure>
  </section>`;
});

hexo.extend.tag.register('rendering_home', () => {
  const ids = Object.keys(projects);
  const cards = Object.entries(projects).map(([id, p]) =>
    `<article><a href="${article(id)}">
      <img alt="" src="/images/rendering-analysis/figures/${p.cover}.png" width="640" height="360">
      <h3 id="series-${id}">${p.game}<i class="fa fa-arrow-right" aria-hidden="true"></i></h3>
      <p>${p.title}</p>
    </a></article>`).join('');
  return `<div class="landing">
    ${viewer(ids, true)}
    <section class="series" aria-labelledby="series-heading">
      <div class="section-title"><h2 id="series-heading">渲染分析</h2>
        <a href="/2026/09/27/rendering-analysis-overview/">系列概览 <span aria-hidden="true">↗</span></a>
      </div>
      <div class="series-grid">${cards}</div>
    </section>
    <section class="author-note"><h2 id="about">关于本站</h2>
      <p>我是 Butteruni。在这里记录计算机图形学、游戏渲染和算法竞赛的学习笔记。</p>
      <a href="/archives/">浏览全部文章 <span aria-hidden="true">→</span></a>
    </section>
  </div>`;
});

hexo.extend.filter.register('after_render:html', html => {
  if (!html.includes('class="site-title"')) return html;
  const scripts = html.includes('class="peanut')
    ? '<script type="module" src="/peanut/viewer.js"></script>' : '';
  // NexT also uses h1 for the masthead on pages that have their own title.
  if (html.includes('<h1 class="post-title"')) {
    html = html.replace(/<h1 class="site-title">([^<]*)<\/h1>/, '<span class="site-title">$1</span>');
  }
  return html.replace('</head>', '<link rel="stylesheet" href="/css/blog.css">' + scripts + '</head>')
    .replace('<nav class="site-nav">', '<nav class="site-nav" aria-label="主导航">');
});
