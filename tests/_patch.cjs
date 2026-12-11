const fs = require('fs');
const p = 'E:/briefready/lib/threads.js';
let s = fs.readFileSync(p, 'utf8');
const before = s;
s = s.replace('parseFloat(m[1])', "parseFloat(m[1].replace(/,/g, ''))");
fs.writeFileSync(p, s);
console.log('changed:', before !== s);