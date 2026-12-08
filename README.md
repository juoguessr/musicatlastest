# GlobalSound — Hugging Face + ytify / SoundCloud / Bandcamp

- ytify : lien conservé, titre/artiste/vignette préremplis quand le lien contient l'identifiant de la vidéo ; les liens courts de partage (ytify.pp.ua/N/…) n'exposent pas de métadonnées, à compléter à la main. Lecture : si le lien contient l'identifiant de la vidéo, le morceau est lu directement dans le site via le lecteur intégré YouTube ; sinon (liens courts), une carte avec le bouton « Ouvrir dans ytify » s'affiche.
- SoundCloud : métadonnées oEmbed + lecteur officiel.
- Bandcamp : titre, artiste, année, vignette + lecteur officiel (morceau ou album).
- Fichiers audio déposés (25 Mo max, droits confirmés) : stockés dans le dataset Hugging Face, lus dans le lecteur natif, bouton « Télécharger le fichier ».
- Le pays = pays cliqué sur le globe ; l'année est obligatoire.

Déploiement : déposez ce dossier sur Netlify. Le token Hugging Face reste côté serveur.
