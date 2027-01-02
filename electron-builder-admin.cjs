'use strict';
const base=require('./package.json').build;
module.exports={
 appId:'local.tunnelark.admin',productName:'隧帆 TunnelSail 管理端',
 extraMetadata:{name:'api-tunnel-switch-admin',main:'admin-main.cjs'},
 directories:{output:'dist-admin'},
 files:['admin-main.cjs','admin-preload.cjs','admin-renderer.js','admin.html','style.css','core.cjs','onboarding.cjs','package.json'],
 win:{...base.win,artifactName:'TunnelSail-Admin-${version}-${arch}-setup.${ext}'},
 mac:{...base.mac,artifactName:'TunnelSail-Admin-${version}-mac-${arch}.${ext}'},
 nsis:base.nsis,portable:{artifactName:'TunnelSail-Admin-${version}-${arch}-portable.${ext}'}
};
