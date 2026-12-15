# Arramooz lexical data notice

Nass includes lexical data derived from **Arramooz Alwaseet**, maintained at https://github.com/linuxscout/arramooz.

Upstream describes Arramooz as an Arabic dictionary for morphological analysis, with manually collected data derived from Ayaspell. The upstream repository identifies the project as GPL-licensed; its LICENSE file specifies GNU General Public License version 2.0. The corresponding license text is included in this directory as `ARRAMOOZ-LICENSE.txt`.

Upstream source files used to build the compact JSON shards:
- `data/nouns/fa3il.csv`
- `data/nouns/maf3oul.csv`
- `data/nouns/masdar.csv`
- `data/nouns/jamid.csv`
- `data/nouns/sifates.csv`
- `data/nouns/moubalagha.csv`
- `data/nouns/mouchabbaha.csv`
- `data/nouns/tafdil.csv`

The JSON shards preserve the Arabic headword, root, source/underlying form, grammatical category, pattern, Arabic definition (where supplied), and vocalized form. They are a transformed subset of upstream lexical data, not a new independently authored dictionary. See the upstream project and license for terms.

Upstream citation:
T. Zerrouki, *Arramooz Alwaseet: Arabic Dictionary for Morphological Analysis*.
https://github.com/linuxscout/arramooz
