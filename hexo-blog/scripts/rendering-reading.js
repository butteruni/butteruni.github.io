'use strict';

const fs = require('fs');
const path = require('path');
const { escapeHTML, unescapeHTML } = require('hexo-util');

// Keep the article URLs descriptive and reuse the original image files.
hexo.extend.generator.register('rendering-figures', () => {
  const base = path.join(hexo.source_dir, 'scene-capture-comparison');
  const figures = path.join(base, 'figures', 'replay');
  const output = (name, file) => ({
    path: 'images/rendering-analysis/figures/' + name,
    data: () => fs.createReadStream(file)
  });
  return [
    output('zzz-hall.png', path.join(base, 'leimi', 'e12209_rt0.png')),
    output('genshin-city.png', path.join(base, 'muou', 'e25393_rt0.png')),
    ...fs.readdirSync(figures).filter(name => name.endsWith('.png'))
      .map(name => output(name, path.join(figures, name)))
  ];
});

// NexT 7 looks up TOC fragments as literal element IDs. Hexo 6 encodes
// non-ASCII fragments, so decode these links before the theme reads them.
hexo.extend.filter.register('after_render:html', html => {
  if (!html.includes('class="rendering-article"')) return html;

  return html.replace(/(<a\b[^>]*\bclass="nav-link"[^>]*\bhref=")#([^"]*)(")/g,
    (link, before, fragment, after) => {
      try {
        return before + '#' + escapeHTML(decodeURIComponent(unescapeHTML(fragment))) + after;
      } catch {
        return link;
      }
    });
});
