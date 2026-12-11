const fs = require('fs');
const html = fs.readFileSync('E:/briefready/public/index.html', 'utf8');
const m = html.match(/<script>([\s\S]*?)<\/script>/g) || [];
let js = '';
m.forEach(s => { js += s.replace(/<\/?script>/g, '') + '\n'; });
fs.writeFileSync('E:/briefready/tests/_ui_check.js', js);
console.log('script blocks:', m.length, 'js bytes:', js.length);
const checks = {
  pipelineSection: html.includes('id="pipeline"'),
  pipelineStages: (html.match(/pipe-stage/g) || []).length,
  scrollProgress: html.includes('scrollProgress'),
  backTop: html.includes('backTop'),
  toast: html.includes('toast'),
  exportBar: html.includes('exportBar'),
  activityLog: html.includes('activityLog'),
  pillarCards: html.includes('pillar-card'),
  navPipeline: html.includes('data-nav="pipeline"'),
  keyboardHints: html.includes('kbd-hints'),
  exportMd: html.includes('exportMd'),
  exportJson: html.includes('exportJson'),
  copyQuestions: html.includes('copyQuestions'),
};
console.log(JSON.stringify(checks, null, 1));
