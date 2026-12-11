import type {EncodedPacket} from 'mediabunny';

// Keep one pending packet per track. Independent pumps can feed all audio (or
// video) into the muxer while the other track is waiting, growing its queues.
export async function* interleavePackets(tracks:AsyncIterable<EncodedPacket>[],onEnd?:(index:number)=>void){
  const iterators=tracks.map(track=>track[Symbol.asyncIterator]());
  try{
    const pending=await Promise.all(iterators.map(iterator=>iterator.next()));
    for(let i=0;i<pending.length;i++)if(pending[i]!.done)onEnd?.(i);
    while(true){
      let selected=-1;
      for(let i=0;i<pending.length;i++)if(!pending[i]!.done&&(selected<0||pending[i]!.value.timestamp<pending[selected]!.value.timestamp))selected=i;
      if(selected<0)return;
      yield {index:selected,packet:pending[selected]!.value};
      pending[selected]=await iterators[selected]!.next();
      if(pending[selected]!.done)onEnd?.(selected);
    }
  }finally{await Promise.allSettled(iterators.map(iterator=>iterator.return?.()));}
}
