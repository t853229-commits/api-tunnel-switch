const fs=require('node:fs'),zlib=require('node:zlib'),path=require('node:path');
function png(n){
const rgba=Buffer.alloc((n*4+1)*n);function pixel(x,y,c){const j=y*(n*4+1)+1+x*4;rgba[j]=c[0];rgba[j+1]=c[1];rgba[j+2]=c[2];rgba[j+3]=255}
for(let y=0;y<n;y++)for(let x=0;x<n;x++){const X=x/n*32,Y=y/n*32,dx=Math.max(0,7-X,X-25),dy=Math.max(0,7-Y,Y-25);if(dx*dx+dy*dy<=33&&X>1&&Y>1&&X<31&&Y<31)pixel(x,y,[39,52,74]);const line=(X>=8&&X<=24&&Math.abs(Y-16)<1.05);const left=(X>=8&&X<=13&&Math.abs(Math.abs(Y-16)-(X-8))<1.05);const right=(X>=19&&X<=24&&Math.abs(Math.abs(Y-16)-(24-X))<1.05);if(line||left||right)pixel(x,y,[255,255,255])}
function crc(b){let c=0xffffffff;for(const q of b){c^=q;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0)}return(c^0xffffffff)>>>0}
function chunk(t,d){let b=Buffer.concat([Buffer.from(t),d]),l=Buffer.alloc(4),c=Buffer.alloc(4);l.writeUInt32BE(d.length);c.writeUInt32BE(crc(b));return Buffer.concat([l,b,c])}
const ih=Buffer.alloc(13);ih.writeUInt32BE(n);ih.writeUInt32BE(n,4);ih[8]=8;ih[9]=6;
return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(rgba)),chunk('IEND',Buffer.alloc(0))])}
fs.mkdirSync('build',{recursive:true});fs.writeFileSync('build/icon.png',png(512));const p=png(256),h=Buffer.alloc(22);h.writeUInt16LE(1,2);h.writeUInt16LE(1,4);h[8]=0;h.writeUInt16LE(1,10);h.writeUInt16LE(32,12);h.writeUInt32LE(p.length,14);h.writeUInt32LE(22,18);fs.writeFileSync('build/icon.ico',Buffer.concat([h,p]));
const pkg=JSON.parse(fs.readFileSync('package.json'));pkg.build.win.icon='build/icon.ico';pkg.build.mac.icon='build/icon.png';pkg.build.win.artifactName='api-tunnel-switch-\${version}-\${arch}-setup.\${ext}';fs.writeFileSync('package.json',JSON.stringify(pkg,null,2)+'\n');