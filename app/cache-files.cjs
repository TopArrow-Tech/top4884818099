'use strict';
const path=require('node:path');
const CACHE_ENGINE=2;
function cacheFiles(dir,{id,revision,engine=CACHE_ENGINE}) {
  const suffix=Number(engine)>=2?`-v${Number(engine)}`:'';
  const base=path.join(dir,'cache',`${Number(id)}-${revision}${suffix}`);
  return {thumb:base+'.jpg',preview:base+'.preview.jpg'};
}
module.exports={CACHE_ENGINE,cacheFiles};
