import {test} from 'node:test';
import assert from 'node:assert/strict';
import {downloadMetrics,formatBytes} from '../src/download-metrics.ts';
import {validDownloadRecord} from '../src/download-record.ts';

test('download metrics retain estimated track totals and confirmed final file sizes independently',()=>{
  const source=downloadMetrics({scope:'source',bytes:1024,total:2048,estimated:true,speed:512});
  assert.equal(source.total,2048);assert.equal(source.estimated,true);assert.equal(source.finalSize,undefined);
  const file=downloadMetrics({scope:'file',bytes:2100,total:2100,finalSize:2100,estimated:false});
  assert.equal(file.finalSize,2100);assert.equal(file.estimated,false);
  assert.equal(formatBytes(1048576),'1 MiB');
});
test('invalid or unbounded metrics cannot enter a restored download',()=>{
  const record={id:'12345678-1234-1234-1234-123456789abc',filename:'YouTube-test.mp4',phase:'preparing',text:'Preparando',updated:Date.now()};
  assert.equal(validDownloadRecord({...record,metrics:{scope:'source',bytes:20,total:100,estimated:true}}),true);
  for(const value of [{scope:'file',total:Infinity},{scope:'file',bytes:-1},{scope:'file',total:33*1024**3},{scope:'file',estimated:'true'},{scope:'untrusted',total:100}]){
    assert.equal(downloadMetrics(value),undefined);assert.equal(validDownloadRecord({...record,metrics:value}),false);
  }
});
