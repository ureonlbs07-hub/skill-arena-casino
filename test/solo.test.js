const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const source = require('node:fs').readFileSync(require.resolve('../public/app.js'), 'utf8')
const {orientTileForSide} = require('../src/modules/game/game.rules')
function setup(hand) {
  const ctx = vm.createContext({
    currentBoard:[[2,3]], hand, soloBotHand:[[0,1]], soloStock:[],
    soloGame:true, soloRoundToken:1, soloTurnPlayer:'solo-machine',
    window:{setTimeout:fn=>fn()}, setSoloTurn:id=>ctx.turn=id,
    finishSoloBlocked:()=>ctx.turn='blocked'
  })
  for (const name of ['getBoardEnds','soloMoves','orientSoloTile','runSoloMachineTurn']) {
    const start = source.search(new RegExp('^(async )?function '+name+'[(]', 'm'))
    assert.ok(start >= 0)
    vm.runInContext(source.slice(start,source.indexOf('\n}',start)+2),ctx)
  }
  return ctx
}
for (const [tile, result] of [[[2,5],'solo-human'],[[3,6],'solo-human'],[[4,5],'blocked']]) {
  test('monte vazio e máquina sem saída, mão '+tile+' → '+result, async () => {
    const ctx=setup([tile])
    await ctx.runSoloMachineTurn(1)
    assert.equal(ctx.turn,result)
  })
}
test('solo e online concordam nas 2744 combinações de pontas, peça e lado',()=>{
  const ctx=setup([])
  for(let l=0;l<=6;l++) for(let r=0;r<=6;r++) {
    ctx.currentBoard=[[l,r]]
    for(let a=0;a<=6;a++) for(let b=a;b<=6;b++) {
      for(const side of ['left','right']) {
        const tile=[a,b]
        const valid=tile.includes(side==='left'?l:r)
        const solo=ctx.orientSoloTile(tile,side)
        assert.equal(ctx.soloMoves([tile]).some(m=>m.side===side),valid)
        const online=()=>orientTileForSide(tile,side,ctx.currentBoard)
        if(valid) assert.deepEqual(Array.from(solo),online())
        else {
          assert.equal(solo,null)
          assert.throws(online)
        }
      }
    }
  }
})
