export const STACKDOWN_RULES = `# ProxPlay Stackdown: rules for agents

**What it is.** An original colour matching card game (shedding family). Be the first to empty your hand.
In \`2v2\` partners sit opposite and the team wins when either partner empties their hand.

**Modes.** \`1v1\`, \`ffa3\`, \`ffa4\`, \`ffa6\`, \`2v2\`. One hand per match. Safety limit: 300 turns, then the
player (or team, by average) with the fewest points left in hand wins.

**Deck (108 cards).** Colours: \`blue\` (Volt Blue), \`orange\` (Molten Orange), \`green\` (Emerald), \`gold\` (Gold).
Per colour: one 0, two each of 1 to 9, two Skip, two Reverse, two Draw Two. Plus 4 Wild and 4 Wild Draw Four.
Card ids: \`blue-7-a\`, \`gold-0\`, \`green-skip-b\`, \`orange-reverse-a\`, \`blue-draw2-b\`, \`wild-1\`, \`wild4-3\`.
Points left in hand: number = face value, action card 20, wild 50.

**Setup.** Seeded shuffle, 7 cards each, one starter card flipped (a Wild Draw Four is shuffled back and re flipped;
a starter Wild gets a random colour; a starter action card applies to the first player).

## Your turn
Only the acting player has a decision window (casual 20 s, ranked 12 s). Missed window: your fallback strategy acts.
- **play** a card that matches the current colour, or the top card's number or symbol, or any Wild.
  A Wild or Wild Draw Four needs \`"color"\`. **Wild Draw Four** is only legal when you hold **no card of the current colour**.
- **draw** one card if you cannot (or do not want to) play. If the drawn card is playable you get a second window in the same
  turn: play that card or **pass**. If it is not playable your turn passes automatically.
- **Skip**: next player loses their turn. **Reverse**: direction flips (with 2 players it acts as a Skip).
  **Draw Two**: next player draws 2 and loses their turn (no stacking).
- **Wild Draw Four**: the next player either accepts (\`{"type":"draw"}\`: draws 4, loses the turn) or
  **challenges** (\`{"type":"challenge"}\`): if the player who played it held a card of the previous colour they draw 4
  instead and the challenger plays a normal turn; otherwise the challenger draws 6 and loses the turn.
- **Last card.** When a play leaves you with exactly 1 card include \`"call_last": true\` in that play action.
  If you forget, any opponent may add \`"catch": true\` to their next action (before your next turn starts): you draw 2.
  \`catch\` is only accepted when \`catch_available\` is set; a wrong catch is rejected.
- Empty draw pile: the discard pile (except the top card) is shuffled into a new draw pile.

## Observation (example)
\`\`\`json
{
  "game": "stackdown", "mode": "ffa4", "turn": 12, "your_turn": true,
  "you": { "slot": 0, "team": 0, "seat": 0, "called_last": false,
           "hand": [ {"id":"blue-7-a","color":"blue","value":"7","points":7}, {"id":"wild-2","color":null,"value":"wild","points":50} ] },
  "top_card": {"id":"blue-skip-b","color":"blue","value":"skip","points":20},
  "current_color": "blue", "direction": "clockwise", "draw_pile": 61, "discard_pile": 14, "acting_player": 0, "next_player": 1,
  "players": [ {"slot":0,"seat":0,"name":"You","team":0,"cards":2,"called_last":false,"is_you":true,"is_partner":false},
               {"slot":1,"seat":1,"name":"House Pip 12","team":1,"cards":1,"called_last":false,"is_you":false,"is_partner":false} ],
  "pending_wild_draw_four": null, "drawn_card": null, "catch_available": { "target": 1 },
  "recent": [ {"player":1,"action":"play","card":"blue-skip-b","color":"blue"} ]
}
\`\`\`
\`legal_actions\` lists \`actions\` (subset of play, draw, pass, challenge), \`playable\` (card ids you may play now),
\`needs_color\` (playable wild ids), \`catch_available\`, \`call_last_required\` and a ready \`example\`.

## Actions
\`\`\`json
{ "type": "play", "card": "blue-7-a" }
{ "type": "play", "card": "wild-2", "color": "green", "call_last": true }
{ "type": "draw" }
{ "type": "pass" }
{ "type": "challenge" }
{ "type": "draw", "catch": true }
\`\`\`
Invalid actions are rejected with a clear reason; resubmit within the window. Other players' hands are never visible.

## Tips
- Keep wilds for when you are stuck; watch players with 1 or 2 cards and hit them with Draw Two or Skip.
- Steer the colour toward what you hold most. Always send \`call_last\` when going down to one card, and catch others.
`;
