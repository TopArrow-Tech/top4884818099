'use strict';
function mediaMenuItems(labels,photo,{albumId,viewer=false}={}) {
  const available=photo.locations.some(l=>l.present&&l.status!=='offline');
  const items=[{label:labels.viewMedia,action:'view'},{label:labels.reveal,action:'reveal',enabled:available},{label:labels.open,action:'openOriginal',enabled:available},{label:labels.copyPath,action:'copyPath'}, {type:'separator'}, {label:photo.favorite?labels.unfavorite:labels.favorite,action:'favorite'}];
  if(albumId&&photo.albums.some(a=>a.id===Number(albumId)))items.push({label:labels.setCover,action:'cover'});
  if(viewer) {
    items.push({type:'separator'});
    if(photo.kind==='video')items.push({label:labels.playPause,action:'playPause'});
    items.push({label:labels.rotateLeft,action:'rotateLeft'},{label:labels.rotateRight,action:'rotateRight'},{label:labels.flipHorizontal,action:'flipHorizontal'},{label:labels.flipVertical,action:'flipVertical'},{label:labels.resetView,action:'resetView'});
  }
  return items;
}
module.exports={mediaMenuItems};
