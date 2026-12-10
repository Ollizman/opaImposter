# Imposter

A pass-the-phone word game for people in the same room.

## Play

Open `index.html` on a computer, or the GitHub Pages link on a phone. One phone is enough.

1. Add 3 to 10 players in the order they are sitting. After the first round, the next round starts in a new random order.
2. Deal the cards and pass the phone. Each person opens only their own card.
3. Regular players see the word, and *** where the hint is. The imposter sees the hint instead of the word.
4. Each person says one short clue out loud and does not say the word.
5. After the last card, COUNT THE VOTES IN THE PLAYER LIST ORDER. Plus adds the current person's vote. Minus takes back the last plus, and the next plus is that same person's vote again.
6. A player who votes for the imposter scores 1 if the imposter is caught, and 0.5 if the imposter gets away. The imposter scores half the number of players when they get away, to one decimal. The result shows the round and the session total. A leaderboard is saved on the phone.
7. A tie that includes the imposter goes to a second vote between the tied players. If that vote ties again, the imposter wins. If the first tie does not include the imposter, the imposter wins straight away.

Spoken clues stay in the room. They are not typed in. Refreshing the page during a card returns to the handoff screen.

## Host on GitHub

This is a static site, so GitHub Pages can host it for free from a public repository.

1. Create a public GitHub repository and push this folder.
2. Open Settings, then Pages.
3. Deploy from the `main` branch, folder `/` (root).
4. Open `https://<user>.github.io/<repo>/`.

Paths are relative, so the site works in a project subfolder.
