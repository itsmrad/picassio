# Team or one model

A team is a strong model that writes the script, small models that fill in scenes side by side, and a
middle model that reviews. Is that better than one strong model that does everything?

**Not in quality. It is cheaper, and quicker for longer videos.** The numbers are in
[results](results.md).

## Strong lead with small workers, against one strong model

| Video | Time, team / one | Cost, team / one | Judge preferred |
| --- | --: | --: | --- |
| 30 seconds, round 1 | 50 s / 39 s | $0.106 / $0.147 | team, twice |
| 30 seconds, round 2 | 31 s / 28 s | $0.053 / $0.075 | one each |
| 60 seconds, round 1 | 56 s / 60 s | $0.133 / $0.184 | **one model, twice** |
| 60 seconds, round 2 | 40 s / 45 s | $0.071 / $0.136 | **one model, twice** |
| 3 minutes | 99 s / 142 s | $0.211 / $0.419 | team, twice |
| 5 minutes | 133 s / 193 s | $0.300 / $0.571 | **one model, twice** |

- **Quality: no clear winner.** Of twelve verdicts on six pairs of videos, seven went to the single model and
  five to the team. With one video for each way, the script that a model happens to write matters more than
  the way of working.
- **Cost: the team is about half the price from 3 minutes on**, and a quarter to a half cheaper below.
- **Time: the team is about 30% quicker from 3 minutes on.** Up to a minute there is little to gain, and
  at 30 seconds the team was slower.

The 60 second video of round 2, first by one strong model and then by the team:

![Eight scenes by one strong model: clear steps and two tables](images/60s-one-strong.jpg)

![Eight scenes by the team: similar pictures, with "Not your router" under "Restart helps"](images/60s-strong-lead.jpg)

## Where the team is worse

- **Up to a minute.** At 60 seconds the judge took the single model all four times, for a tidier order and
  clearer tables. At 30 seconds the team is slower.
- **More goes wrong before it is right.** 68% of the scenes were right at once, against 86%. Checks and
  repairs hide most of this from the viewer, but they take time.
- **Small slips stay.** The strong lead's 20 minute video kept 15 small problems, and its 3 minute video 6.
  The single model kept none, up to the 5 minutes that we tried.
- **Pictures by different workers can disagree.** The reviewer found colours that meant one thing in one
  chart and the opposite in the next.

## A team of small models

It lost all ten verdicts against the strong lead, from 30 seconds to 20 minutes. It also costs about twice
as much as one small model, and we did not compare those two directly. A team does not make up for a weak
script. It costs 2 cents for 5 minutes, so it can still serve a rough draft.

## Side by side, or one after the other

The same strong lead, with workers at the same time or in turn, in round 2:

| Video | Side by side | In turn | Saved |
| --- | --: | --: | --: |
| 30 seconds | 31 s | 39 s | 8 s |
| 60 seconds | 40 s | 50 s | 10 s |
| 3 minutes | 99 s | 127 s | 28 s |

The script cannot be shared out and takes about two thirds of the time of a 3 minute video. So more workers
would help little. A quicker script would.

## What the app does

- **Up to about 8 scenes, or a minute: one strong model.** This is the limit we drew from these runs. It
  costs 2 to 7 cents more than a team.
- **Longer: a strong lead with small workers**, because it costs half as much and is quicker. Someone who
  wants one strong model for a long video can choose "single". The 5 minute pair suggests that this can be
  worth the money.
- **Never a small lead by itself.** If a person picks a small model for the script, it works alone, because a
  team would not help.

## What would settle it

At least five videos for each way and brief, judged by people and by models of more than one company. Our
runs are too few to prove a difference in quality, in either direction.
