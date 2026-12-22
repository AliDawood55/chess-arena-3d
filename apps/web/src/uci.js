// Protocol-neutral coordinate notation, shared by both distribution profiles.
export const UCI_MOVE=/^[a-h][1-8][a-h][1-8][qrbn]?$/;
export function parseUci(move){
 if(typeof move!=='string'||!UCI_MOVE.test(move))throw Error('Invalid engine move');
 return {from:move.slice(0,2),to:move.slice(2,4),...(move.length===5?{promotion:move[4]}:{})};
}
