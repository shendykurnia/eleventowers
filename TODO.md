# To do

Things decided on but not built yet. Newest thinking at the top of each section.

## Tabled

- **Report a problem.** A menu item that makes a link holding the exact tower, the
  last 30 or so player actions (including every refusal and its message), the game
  version and the screen size. On a phone it opens the share sheet. No server, no
  account. Tabled on 2026-12-29: not needed yet.

## Next, in this order (gameplay expert's ranking, 2026-12-29)

1. **Stars.** Three per tower, each a one-line goal; the third opens plot 2. Mini games
   and contracts need this first: without a goal, their rewards count toward nothing.
2. **Elevator Rush**, the first and only mini game for now. Its trigger (long waits) and
   its art (cars, people) already exist. First offered at the first 08:00 rush at least
   one game day after extra cars unlock, while there are long waits: "Morning rush! Help
   run the elevator?" Expires after one game hour. Reward: no long waits until midnight,
   plus star progress.
3. **A second plot**, without skybridges: the big thing to save for.

## Getting around (design agreed, not built)

Worth building while the tower still fits one screen:

- An alert chip in the top bar ("! 2"), shown only while a tenant has given notice. A
  tap glides to the worst room, selects it and opens its inspector; tap again for the
  next.
- Picking a build card while zoomed in returns to the whole tower if the suggested
  spot is off screen.

For towers of 20 to 40 floors and for several towers:

- A floor rail: the floor numbers become a thin strip showing the whole tower in
  miniature, with a bracket for what is on screen. Drag to scrub, tap to jump. Dots mark
  floors that need attention. The default view becomes fit-to-width with vertical scroll.
- In build mode the camera follows the ghost and scrolls when dragged near an edge.
- The "1/11" chip opens a skyline of plots, each with its own alert dot.

## Later

- **Upgrades on each room.** Same shape as the elevator kinds (`ELEVATORS` in
  `src/sim/defs.ts`): one level per room, bought from its inspector ("Upgrade · $X"),
  priced at half the build cost, one effect in one line, no extra running cost,
  permanent. Introduce one room type at a time, after elevator upgrades have settled.
- **Wear and repairs**, together with the Fix It mini game.
- **Ground rent**, together with the second plot.
- **A bank loan** for when cash goes below zero. Today cash can go negative and nothing
  switches off; building is simply refused until it recovers.
- **The other five mini games**: Lunch Line, Fix It, Window Shine, Moving Day, Critic's
  Tour.
- **City contracts, skybridges, tenant stories.**
- **iOS and Android wrappers.**

## Known gaps

- Money still piles up from about ten days after topping out (about $148k a day with
  nothing left to buy once the Sky elevator is in). Running costs slow it; only more
  things to buy stop it. The second plot is the real fix.

- The design canvas's rules board is out of date against the code.
- Not yet tested on a real phone by us, or by ear for sound.
