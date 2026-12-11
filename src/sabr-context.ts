import {BinaryReader,BinaryWriter} from '@bufbuild/protobuf/wire';
type Field={number:number;wire:number;raw:Uint8Array;payload?:Uint8Array};
function fields(bytes:Uint8Array):Field[]{
  if(bytes.length>131072)throw new Error('Trabalho SABR grande demais.');
  const reader=new BinaryReader(bytes);const result:Field[]=[];
  while(reader.pos<reader.len){
    if(result.length>2000)throw new Error('Trabalho SABR inválido.');
    const start=reader.pos;const[number,wire]=reader.tag();
    if(wire===3||wire===4)throw new Error('Trabalho SABR inválido.');
    const payload=wire===2?reader.bytes():undefined;
    if(wire!==2)reader.skip(wire);
    result.push({number,wire,payload,raw:bytes.subarray(start,reader.pos)});
  }
  return result;
}
function join(list:Field[]){const writer=new BinaryWriter();for(const field of list)writer.raw(field.raw);return writer.finish();}
function nested(number:number,payload:Uint8Array):Field{return{number,wire:2,payload,raw:new BinaryWriter().tag(number,2).bytes(payload).finish()};}

// Keep the page's opaque attestation extensions intact. Decoding and re-encoding
// just the known protobuf schema discards fields added by newer YouTube players.
export function mergeNativeSabr(generated:Uint8Array,original:Uint8Array){
  const request=fields(generated),native=fields(original);
  const originalContext=native.find(f=>f.number===19)?.payload;
  const generatedContext=request.find(f=>f.number===19)?.payload;
  if(originalContext&&generatedContext){
    const old=fields(originalContext),fresh=fields(generatedContext);
    const mutable=new Set([3,5,6]); // playback cookie and updated SABR contexts
    const combined=[...old.filter(f=>!mutable.has(f.number)),...fresh.filter(f=>mutable.has(f.number)||!old.some(o=>o.number===f.number)),
      ...old.filter(f=>mutable.has(f.number)&&!fresh.some(n=>n.number===f.number))];
    const index=request.findIndex(f=>f.number===19);request[index]=nested(19,join(combined));
  }
  const oldState=native.find(f=>f.number===1)?.payload;
  const freshState=request.find(f=>f.number===1)?.payload;
  if(oldState&&freshState){const old=fields(oldState),fresh=fields(freshState);request[request.findIndex(f=>f.number===1)]=nested(1,join([...fresh,...old.filter(f=>!fresh.some(n=>n.number===f.number))]));}
  const mutableRequest=new Set([1,2,3,4,5,16,17,18,19,22,23,24,25,1000]);
  return join([...request,...native.filter(f=>!mutableRequest.has(f.number)&&!request.some(n=>n.number===f.number))]);
}
