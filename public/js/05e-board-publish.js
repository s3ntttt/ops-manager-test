// Hands the Summary's name lists to the Plot Board page (/board/). That page is a separate page, so the lists travel
// through localStorage (same site, same browser). renderSummary() calls this every time the Summary is built.
function opsBoardPublish(payload){
  try{ localStorage.setItem('ops_board_list', JSON.stringify(payload)); }catch(e){ /* storage blocked: the board page just shows its "open the Roster first" note */ }
}
