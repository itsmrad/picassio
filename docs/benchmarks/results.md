# Results

Every run finished without a failed step. How they were made is in [methodology](methodology.md).

"Right at once" to "plain title" count scenes by who got them right: the first try, a repair by the same
model, one try by the model that wrote the script, or nobody. A plain title still tells the point of the
scene, and the run says which scenes they are.

## Round 2

### 30 seconds

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 30 s | $0.004 | 5k / 14k / 6k | 3 | 0 | 2 | 0 | 1 | 1 | 66 of 72 |
| one strong | 28 s | $0.075 | 2k / 5k / 3k | 5 | 5 | 0 | 0 | 0 | 0 | 73 of 72 |
| small team | 47 s | $0.007 | 9k / 22k / 11k | 4 | 4 | 0 | 0 | 0 | 0 | 68 of 72 |
| strong lead | 31 s | $0.053 | 10k / 22k / 4k | 5 | 4 | 1 | 0 | 0 | 0 | 65 of 72 |
| strong lead in turn | 39 s | $0.072 | 8k / 24k / 5k | 5 | 3 | 2 | 0 | 0 | 0 | 75 of 72 |
| middle lead | 30 s | $0.038 | 7k / 17k / 5k | 4 | 3 | 1 | 0 | 0 | 0 | 68 of 72 |

### 60 seconds

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 31 s | $0.004 | 7k / 14k / 6k | 8 | 7 | 1 | 0 | 0 | 0 | 142 of 143 |
| one strong | 45 s | $0.136 | 7k / 10k / 5k | 8 | 6 | 2 | 0 | 0 | 0 | 148 of 143 |
| small team | 59 s | $0.009 | 21k / 31k / 12k | 7 | 5 | 2 | 0 | 0 | 0 | 133 of 143 |
| strong lead | 40 s | $0.071 | 13k / 27k / 6k | 8 | 5 | 3 | 0 | 0 | 1 | 157 of 143 |
| strong lead in turn | 50 s | $0.068 | 15k / 35k / 8k | 7 | 3 | 4 | 0 | 0 | 0 | 158 of 143 |
| middle lead | 43 s | $0.061 | 20k / 36k / 8k | 8 | 6 | 1 | 1 | 0 | 0 | 149 of 143 |

### 3 minutes

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 95 s | $0.012 | 18k / 27k / 21k | 23 | 15 | 8 | 0 | 0 | 0 | 410 of 430 |
| one strong | 142 s | $0.419 | 20k / 23k / 17k | 23 | 18 | 5 | 0 | 0 | 0 | 442 of 430 |
| small team | 106 s | $0.022 | 52k / 72k / 31k | 20 | 14 | 6 | 0 | 0 | 0 | 405 of 430 |
| strong lead | 99 s | $0.211 | 50k / 74k / 21k | 24 | 16 | 7 | 1 | 0 | 6 | 438 of 430 |
| strong lead in turn | 127 s | $0.223 | 47k / 98k / 19k | 24 | 14 | 9 | 1 | 0 | 3 | 442 of 430 |
| middle lead | 101 s | $0.128 | 54k / 69k / 27k | 22 | 12 | 9 | 1 | 0 | 4 | 414 of 430 |

### 5 minutes

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 118 s | $0.017 | 37k / 46k / 26k | 34 | 23 | 7 | 0 | 4 | 6 | 686 of 717 |
| one strong | 193 s | $0.571 | 28k / 29k / 22k | 36 | 33 | 3 | 0 | 0 | 0 | 726 of 717 |
| small team | 118 s | $0.024 | 59k / 138k / 33k | 38 | 30 | 8 | 0 | 0 | 0 | 674 of 717 |
| strong lead | 133 s | $0.300 | 74k / 133k / 28k | 37 | 26 | 11 | 0 | 0 | 2 | 746 of 717 |
| middle lead | 88 s | $0.144 | 69k / 116k / 22k | 36 | 27 | 8 | 1 | 0 | 2 | 728 of 717 |

### 20 minutes

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| small team | 443 s | $0.109 | 321k / 700k / 137k | 121 | 93 | 28 | 0 | 0 | 1 | 2746 of 2869 |
| strong lead | 455 s | $1.073 | 282k / 872k / 101k | 135 | 91 | 41 | 2 | 1 | 15 | 2871 of 2869 |

From round 1. A stray bracket in the model's answers cost it 12 scenes, which has been fixed since:

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 565 s | $0.083 | 187k / 274k / 122k | 111 | 75 | 24 | 0 | 12 | 26 | 2738 of 2869 |

## Round 1

### 30 seconds

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 26 s | $0.004 | 8k / 4k / 6k | 4 | 3 | 1 | 0 | 0 | 0 | 67 of 72 |
| one strong | 39 s | $0.147 | 10k / 2k / 5k | 6 | 6 | 0 | 0 | 0 | 0 | 72 of 72 |
| small team | 45 s | $0.007 | 17k / 26k / 9k | 4 | 2 | 1 | 0 | 1 | 0 | 70 of 72 |
| strong lead | 50 s | $0.106 | 11k / 24k / 8k | 5 | 4 | 1 | 0 | 0 | 0 | 65 of 72 |
| strong lead in turn | 47 s | $0.102 | 11k / 25k / 7k | 5 | 3 | 2 | 0 | 0 | 0 | 64 of 72 |
| middle lead | 42 s | $0.066 | 12k / 18k / 7k | 4 | 2 | 2 | 0 | 0 | 0 | 68 of 72 |

### 60 seconds

| Way | Time | Cost | Tokens in / from cache / out | Scenes | Right at once | Repaired | Strong model | Plain title | Small problems left | Words |
| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| one small | 29 s | $0.004 | 4k / 9k / 6k | 7 | 6 | 1 | 0 | 0 | 0 | 128 of 143 |
| one strong | 60 s | $0.184 | 6k / 7k / 8k | 8 | 8 | 0 | 0 | 0 | 0 | 143 of 143 |
| small team | 53 s | $0.009 | 28k / 51k / 12k | 8 | 4 | 4 | 0 | 0 | 0 | 144 of 143 |
| strong lead | 56 s | $0.133 | 14k / 31k / 9k | 8 | 5 | 3 | 0 | 0 | 1 | 151 of 143 |
| strong lead in turn | 80 s | $0.167 | 25k / 45k / 13k | 9 | 4 | 5 | 0 | 0 | 0 | 165 of 143 |
| middle lead | 40 s | $0.052 | 14k / 31k / 8k | 8 | 4 | 4 | 0 | 0 | 3 | 148 of 143 |

## What a judge preferred

Each way against "strong lead". Every pair was judged twice, with the order changed.

| Video | one small | one strong | small team | middle lead |
| --- | --- | --- | --- | --- |
| 30 seconds, round 1 | | lost both | | |
| 30 seconds, round 2 | lost both | won one, lost one | lost both | lost both |
| 60 seconds, round 1 | | **won both** | | |
| 60 seconds, round 2 | lost both | **won both** | lost both | won one, lost one |
| 3 minutes, round 2 | lost both | lost both | lost both | lost both |
| 5 minutes, round 2 | not judged | **won both** | lost both | not judged |
| 20 minutes, round 2 | not judged | not made | lost both | not made |

The 3 minute pair with "one strong" was judged once more, with the same result.

What decided it, in the judge's words:

- 3 minutes, one strong: "a wrong figure in the centre of its 40-year donut".
- 3 minutes, small team: "growth is most of the 10-year total when it is only $5,300 of $17,300".
- 5 minutes, strong lead: "the list of sunlight's colours leaves out blue".
- 5 minutes, small team: "a meaningless '1 vs 1' donut chart".
- 60 seconds, strong lead: puts "Not your router" under "Restart helps".

Wrong charts led to a new check: a chart may hold only figures that the narrator or the brief gives, and
parts must add up to their whole.

## Two films

The 3 minute brief again, with a voice, captions, and export at 1080p. "Strong lead" made both. Money
includes the voice. The scripts are in [film-scripts](film-scripts.md).

| | Film 1 | Film 2 |
| --- | --- | --- |
| Made | with several scenes made again by hand | in one pass, nothing changed by hand |
| Cost | $0.316 | $0.378 |
| Brief to project | not comparable | 135 s |
| Export | not measured | 110 s, on a busy machine |
| Length | 3:16 | 3:35 |
| Scenes that show a thing moving | 0 of 24 | 5 of 23 |

![Film 1: a title, small charts, and several nearly empty frames](images/film-v1.jpg)

*Film 1, one frame every 16 seconds. Frames are empty while the narrator comes to the point, one chart
invents a curve, and the snowball is never shown.*

![Film 2: a snowball grows as it rolls down a hill, between charts and comparisons](images/film-v2.jpg)

*Film 2, one frame every 17 seconds. The snowball returns and grows. Still weak: charts with two bars leave
the lower part of the frame empty, one comparison says only "small" and "giant", the running counter
names the wrong thing while it counts, and scene 11 ended as a plain title because of a wrong check.*

Both films are longer than the 3:00 that was asked for. The voice speaks more slowly than the 150 words a
minute that we plan with, and both scripts have a few words too many.
