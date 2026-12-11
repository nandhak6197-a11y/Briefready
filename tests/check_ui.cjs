const fs = require('fs');
const html = fs.readFileSync('E:/briefready/public/index.html', 'utf8');
const m = html.match(/<script>([\s\S]*)<\/script>/);
new Function(m[1]);
console.log('JS syntax OK, script bytes:', m[1].length);
console.log('has topBanner:', html.includes('topBanner'));
console.log('has siteHeader:', html.includes('siteHeader'));
console.log('has about section:', html.includes('id="about"'));
console.log('nav links:', (html.match(/data-nav=/g) || []).length);