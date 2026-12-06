## v2.6.0

### Taktik parle trois langues : français, anglais et espagnol

Après l'anglais en 2.5.0, voici l'espagnol : toute l'appli existe maintenant en trois langues, à choisir avec le petit globe en haut de la barre latérale (ou **Auto**, qui suit la langue du jeu). Tout est traduit : réglages, assistant de démarrage, récap des combats, liste de farm, fenêtre de suivi, overlay OBS et affichage tête haute.

- **Jeu en espagnol** : l'appli lit les logs espagnols (sorts, dégâts, soins, armure, butin, kamas) et, en langue **Auto**, passe en espagnol d'elle-même.
- **Noms du jeu** : objets, sorts et classes sous leur nom espagnol officiel.
- **Nouveautés** : en espagnol, elles s'affichent en anglais, en attendant leur traduction.

### Améliorations

- **Sélecteur de langue** : il affiche le code de la langue (FR, EN, ES), lisible même dans une barre latérale étroite.
- **Barre latérale** : dans une fenêtre peu haute, elle se resserre au lieu de défiler, et un libellé trop long se termine par « … » au lieu de l'élargir.
- **Guide de l'affichage tête haute** : son texte est maintenant traduit, il restait en français.

## v2.5.0

### Taktik parle anglais

Toute l'appli est maintenant disponible en anglais : réglages, assistant de démarrage, récap des combats, liste de farm, fenêtre de suivi, overlay OBS, affichage tête haute et nouveautés.

- **Choisir la langue** : le petit globe à côté de **Taktik**, en haut de la barre latérale, et dès la première page de l'assistant de démarrage.
- **Auto** (par défaut) : l'appli prend la langue de ton jeu dès qu'elle la repère dans ses logs, sinon celle de Windows. Tu peux aussi choisir le français ou l'anglais toi-même.
- **Noms du jeu** : les objets, les sorts et les classes s'affichent sous leur nom anglais officiel, dans le récap comme dans la liste de farm et l'import de builds.
- **Changement en direct** : changer de langue met à jour toutes les fenêtres ouvertes, sans relancer l'appli.
- Les noms des monstres restent ceux que le jeu écrit dans ses logs.

### Corrections

- **OBS & diagnostic** : dans une fenêtre peu haute, la mention sur Ankama en bas de page ne passe plus par-dessus la carte **Configuration** ; la page défile.

## v2.4.3

### Les icônes de la liste de farm arrivent bien plus vite

- **Chargement des icônes** : la première fois qu'un objet s'affiche, son icône est téléchargée. Elles l'étaient une par une, et la fenêtre attendait la dernière avant de toutes les montrer : une liste bien remplie pouvait rester sans icônes une dizaine de secondes. Elles sont maintenant téléchargées plusieurs à la fois et apparaissent au fur et à mesure.
- **Fenêtre de suivi du farm** : elle se met à jour dès que des icônes arrivent, même quand c'est le récap des combats qui les a demandées. Avant, elle pouvait rester sans icônes jusqu'à la modification suivante de la liste.
- **Soutenir le projet** : un lien vers la page Ko-fi de Taktik, pour ceux qui veulent donner un coup de pouce.

## v2.4.2

### Couper l'overlay OBS d'un clic

- **Overlay OBS** : nouvel interrupteur dans **Affichage**. Éteint, la source OBS n'affiche plus rien (ni sorts, ni compteur de dégâts), sans avoir à la retirer de ta scène. Rallume-le et tout revient au sort suivant.
- L'**affichage tête haute** n'est pas concerné : il continue de fonctionner, que l'overlay OBS soit allumé ou non.

## v2.4.1

### Le pack d'objets arrive tout seul, sans redémarrer

Avec la 2.4.0, l'appli téléchargeait les objets, les recettes et leurs icônes au lancement, mais ne s'en servait qu'au lancement suivant. Il fallait parfois redémarrer deux ou trois fois avant de voir les icônes du butin ou de pouvoir importer un build.

- **Utilisé tout de suite** : dès que le pack est téléchargé, le récap, la liste de farm et la fenêtre de suivi se mettent à jour d'eux-mêmes. Plus besoin de relancer l'appli.
- **Connexions lentes** : le téléchargement a maintenant le temps qu'il lui faut. En cas d'échec (connexion pas encore prête, coupure…), il est retenté tout seul quelques minutes plus tard.
- **État du pack** : dans **OBS & diagnostic**, la carte **Configuration** indique la version du pack d'icônes et d'objets, le téléchargement en cours ou l'erreur éventuelle.
- **Import d'un build** : tant que le pack d'objets n'est pas arrivé, l'import l'indique clairement au lieu de déclarer chaque équipement inconnu.

## v2.4.0

### Nouveau : le butin et la liste de farm

Taktik ne s'arrête plus aux dégâts : il relève maintenant ce que tu ramasses et t'aide à farmer ce qu'il te faut. Le récap des combats affiche le butin de chaque combat, et une **liste de farm** suit ta progression objet par objet. Elle reconnaît les recettes, sait importer un build depuis un lien et se suit dans une petite fenêtre au-dessus du jeu.

### Prise en main en 5 étapes

- **1. Ouvre la liste de farm** : bouton **Liste de farm** dans la fenêtre principale, sous **Récap des combats**. Elle est aussi tout en haut de la colonne de gauche du récap, avec son pourcentage de complétion.
- **2. Ajoute un objet** : tape son nom dans **Chercher un objet** (les accents sont facultatifs : « chair mort brule » trouve la Chair de Mort-brûlé), choisis-le dans la liste proposée, indique la quantité puis **Ajouter**. Plus rapide : dans le butin d'un combat, clique sur un objet pour l'ajouter.
- **3. Pour un équipement à crafter**, le panneau **Ce qu'il faut pour le crafter** s'ouvre : choisis la **rareté visée**, garde **Décomposer jusqu'aux ressources** coché pour ne farmer que ce qui se drope ou se récolte, et indique dans **déjà** ce que tu as dans ton sac. **Ajouter** le place dans **À crafter**, avec toutes ses ressources dans la liste.
- **4. Ou importe tout un build** : colle le lien d'un build **Wakfuli** ou **Zenith** dans **Importer un build**, coche les équipements qui t'intéressent, choisis **Crafter** ou **Farmer l'objet** pour chacun, puis ajoute-les. Ils se rangent dans une carte à part, au nom du build.
- **5. Va farmer** : chaque objet que tu reçois fait avancer la liste tout seul. **Ouvrir le suivi** affiche une petite fenêtre toujours au premier plan, avec un anneau de progression par objet et son nom au survol.

### Le butin dans le récap des combats

- Chaque combat gagné affiche une carte **Butin** : les objets ramassés en fin de combat avec leur icône et leur quantité, et les **kamas** gagnés.
- Le butin est celui de **tes comptes** (le jeu écrit « Vous avez ramassé », sans dire quel héros l'a reçu) : il est donc affiché pour le combat, pas pour chaque perso.
- Les objets de ta liste de farm y sont repérés par un badge **Farm**. Clique sur un autre objet pour l'ajouter à ta liste.

### Ce qui fait avancer la liste

- **Compté tout seul** : tout ce que le jeu annonce comme reçu. C'est le cas des combats, des récoltes, des coffres de donjon ouverts, des **achats à l'hôtel de vente**, des objets **fabriqués** et de ce qu'un **autre joueur te donne dans un échange**.
- **Pas compté** : le jeu n'écrit rien quand tu déposes ou retires un objet d'un **coffre de havre-sac**. Un échange entre deux de tes propres persos n'est pas compté non plus, puisque ces objets l'ont déjà été quand ils ont été ramassés.
- Le compteur **possédé** reste modifiable à la main pour coller à ton inventaire (objets déjà en ta possession, vendus, utilisés…).
- Les ingrédients consommés par un craft ne sont **pas** retirés : fabriquer une étape de ta recette ne fait pas reculer ta progression.

### Les objets à crafter

- Les recettes et la rareté des objets viennent des données publiques officielles d'Ankama.
- Chaque objet de **À crafter** se **déplie** (▸) pour montrer ses ressources, avec ce que tu as et ce qu'il faut.
- Toutes les raretés d'un objet sont proposées. Une version **sans recette** (un drop) a une bordure en pointillés. Quand une recette demande la version inférieure de l'objet (une Légendaire qui demande sa Mythique), sa rareté est précisée.
- Dans le panneau de recette, clique sur une **étape de craft** déjà faite pour indiquer que tu n'en as plus besoin : ce qu'il fallait pour la fabriquer est retiré.
- **→ Farmer l'objet** remplace un objet à crafter par l'objet lui-même (pour le droper), et **→ Crafter** fait l'inverse, en un clic.
- **Plus besoin** retire l'objet et tout ce qu'il demandait. Une ressource qui sert aussi à autre chose garde la part qu'il lui faut.

### Les builds importés

- Chaque build importé a sa carte : nom, niveau, **tranche** (186-200, 216-230…), site d'origine et avancement global.
- **Ouvrir le build ↗** l'affiche dans ton navigateur.
- **⟳ Resynchroniser** relit le build sur son site après une modification. Tes choix de la dernière fois sont repris, les nouveaux équipements sont signalés « nouveau », ceux qui ont quitté le build sont listés. Valider remplace ce qui venait du build, sans jamais rien compter en double. Tes compteurs et ce que tu as masqué sont gardés.
- **Plus besoin** sur la carte retire tout ce qui vient du build.
- Le même équipement dans deux builds compte pour chacun d'eux.
- Stratfu ne permet pas à d'autres applications de lire ses builds : ses liens ne peuvent pas être importés.

### Organiser la liste

- Clique sur l'en-tête d'un build pour le **replier** ou le déplier. L'état est retenu d'une ouverture à l'autre.
- **Glisser-déposer** : attrape un objet par sa poignée (⋮⋮) pour changer sa place, le faire entrer dans un build ou l'en sortir.
- L'**œil** masque un objet, un objet à crafter ou tout un build dans la fenêtre de suivi, sans le retirer de la liste.
- **Liste globale des ressources** affiche, quand tu le veux, toutes les ressources cumulées de tes crafts.
- La liste est enregistrée dans `farm_list.json`, à côté de tes réglages. Si l'enregistrement échoue, un message te prévient.

### Divers

- Les icônes des objets sont téléchargées au besoin, la première fois qu'un objet s'affiche, puis gardées sur ton ordinateur.
- Une mention en bas des réglages rappelle que Taktik est une application non officielle, non affiliée à Ankama.

## v2.3.4

### Nouvelle classe : Bellaphone

Le Bellaphone est reconnu : il se choisit dans les réglages comme les autres classes, avec son emblème, et ses 36 sorts ont leur icône. Dans le récap, un allié Bellaphone non configuré est aussi reconnu à sa classe.

### Icônes des sorts à jour

Les icônes reprennent celles du client Wakfu actuel. Elles se mettent maintenant à jour toutes seules : au lancement, l'appli télécharge en arrière-plan les nouvelles icônes quand il y en a, et les utilise à partir du lancement suivant. Plus besoin d'attendre une nouvelle version de Taktik quand Wakfu ajoute ou change un sort.

- **Pandawa** : les nouveaux sorts ont leur icône (Fût Et, Marcher droit, Tunnel vision, Fermentation lactique, Goutte de trop, Cyanooze, Pandapéro, Dernier verre).
- **Nouveaux sorts** : Débalisage massif (Cra), Kaboom (Roublard), Bidouillage (Steamer), Carapace d'épines et La meilleure défense est l'attaque (Féca), et les sorts communs Inspiration, Evasion, Interception, Carnage, Rock, Médecine, Motivation et Fluctuation.
- **Icônes corrigées** : Entrechoquement (Zobal) a sa vraie icône, Portail céleste (Eliotrope) et Transfert sanguin (Sacrieur) prennent celle du jeu.
- **Sorts de quête** : Attirance et Vengeance ont leur icône. Attirance n'affiche plus l'icône du sort Sacrieur du même nom, sauf pour un Sacrieur.

## v2.3.3

### Wakfu Combo Overlay devient Taktik

L'application change de nom et d'icône. Rien ne change dans son fonctionnement.

- **Tes réglages sont repris** : au premier lancement, héros, affichage et combats gardés du récap sont copiés dans le nouveau dossier `Taktik` (`%APPDATA%\Taktik` sous Windows). L'ancien dossier reste en place.
- **OBS** : le chemin `overlay-obs.html` déjà collé dans ta source Navigateur continue de fonctionner, rien à refaire.
- **Lancement avec la session** : si tu l'avais activé, il est repris sous le nouveau nom.
- **Mise à jour** : sous Windows, l'installeur remplace l'ancienne application « Wakfu Combo Overlay » au lieu de s'installer à côté.

## v2.3.2

### Récap : victoire et défaite

Un combat est maintenant une **victoire** dès que du butin est ramassé en fin de combat (ou que l'XP est gagnée, comme avant), et une **défaite** sinon. Un combat terminé sans butin ni XP affiche **Défaite (déduit)**. Un combat gagné sans aucun butin sera donc marqué comme une défaite.

### Récap : dégâts sur une cible et courbe par tour

- Quand un combat compte plusieurs monstres, un menu **Cibles** apparaît à droite des onglets Dégâts et Subis. Choisis un monstre pour ne voir que les dégâts qu'il a reçus : classement, meilleur tour, sorts du combat et éléments se recalculent. Les dégâts qui ne viennent pas d'un sort (vol de vie, marques…) n'ont pas de cible et ne sont pas comptés. Des monstres du même nom restent regroupés.
- Une **courbe cumulée par tour** s'affiche sous les onglets Dégâts, Soins et Armure : une ligne par héros et une ligne pointillée pour l'équipe. Elle suit la cible choisie, ce qui permet de voir la progression des dégâts sur un seul monstre.
- Survole la courbe pour voir, tour par tour, ce que chaque joueur a cumulé et ce que le tour a ajouté. **Clique** sur un tour (ou utilise le curseur **Tour** sous la courbe) pour l'épingler : le détail de chaque joueur affiche alors ce tour au lieu du meilleur. Un second clic, ou **Meilleur tour**, revient à l'affichage habituel.
- Dans le détail d'un joueur, sur l'onglet Dégâts, **Cibles touchées** donne les dégâts de ses sorts par monstre.

## v2.3.1

### Récap : les joueurs non suivis

Le récap affiche maintenant aussi les joueurs du groupe qui ne sont pas dans tes héros : leurs dégâts, soins et sorts sont relevés, marqués **Non suivi**. Si le joueur a gagné de l'XP en fin de combat, c'est un de tes persos : il est signalé **Ton perso · non suivi**. Un bouton **Ajouter à mes héros** permet de le suivre sur l'overlay. Quand la classe n'est pas connue, elle est déduite des sorts lancés (« déduit »).

### Corrections

- Overlay : correction d'une erreur d'initialisation du bouton **Récap** de l'affichage tête haute.
- La barre de contrôle de l'affichage tête haute reste visible quand on redimensionne la fenêtre.

## v2.3.0

### Nouveau : récap des combats

Une nouvelle fenêtre revient sur chaque combat de la session : qui a fait quoi, et comment.

- Ouvre-la avec le bouton **Récap des combats** des réglages, depuis le menu de l'icône de l'appli, ou avec le bouton **Récap** de l'affichage tête haute. Un badge « nouveau » signale un combat que tu n'as pas encore regardé.
- Pour chaque combat : les adversaires, la durée, le nombre de tours, la victoire, et le classement de tes héros en **Dégâts**, **Soins**, **Armure** ou **Dégâts subis**.
- Clique sur un héros pour voir son **meilleur tour** avec les sorts lancés : survole un sort pour voir ce qu'il a fait, coup par coup et cible par cible. Tu as aussi le total de chaque sort sur le combat (les sorts sans dégâts, comme les buffs et invocations, sont listés en grisé à la fin), la répartition par élément, et ses soins, son armure et ses dégâts subis.
- Dans l'onglet **Soins**, tout passe aux soins : meilleur tour de soins, soins par sort et personnes soignées. Les soins qui ne viennent pas d'un sort (vol de vie, marques, passifs) sont comptés à part, sous leur nom. L'onglet **Armure** fait de même pour l'armure donnée : elle compte pour celui qui la donne (une Faille qui protège deux alliés compte pour son lanceur), avec les alliés protégés.
- Le récap se remplit en direct pendant le combat. L'interrupteur **Autres joueurs du groupe** affiche aussi les joueurs que tu ne suis pas.

Pour t'y retrouver dans tes combats :

- **Chercher un monstre**, au-dessus de la liste, propose les monstres rencontrés dans une liste déroulante et ne garde que les combats où ce monstre était présent (majuscules et accents ignorés).
- **Sauvegarder**, à droite des onglets, garde le combat affiché même après la fermeture de l'appli. Les combats sauvegardés des sessions précédentes s'affichent sous **Sauvegardés**, avec leur date.
- Survole un combat terminé pour faire apparaître sa **corbeille**. Un second clic sur « Supprimer ? » le retire du récap (et du disque s'il était sauvegardé).

Le jeu n'indique pas quel sort a fait quels dégâts : l'appli attribue chaque coup au sort lancé juste avant, ou au sort que le jeu nomme quand il le fait. Les soins et l'armure comptent pour celui qui les donne. Un soin sur un allié déjà plein de vie (« +0 PV » dans le jeu) ne compte pas. Les combats sont gardés jusqu'à ce que tu quittes l'appli, sauf ceux que tu sauvegardes.

### Nouveau : compteurs de soins et d'armure

À côté du compteur de dégâts, deux petits compteurs montrent les **soins** (rose) et l'**armure** (vert) que le héros a donnés, dans OBS comme dans l'affichage tête haute. Ils suivent le réglage **Tour / Combat** et restent masqués tant qu'ils valent 0.

Soins et armure comptent pour celui qui les donne : le héros qui joue, le propriétaire d'une marque ou d'un passif (« Marque Husse », « Radiance »…), et le vol de vie pour celui qui se soigne. **Pense à ajuster ta source OBS** : en horizontal, elle gagne environ 90 px de large (854 × 130 au lieu de 766 × 130 pour 8 sorts à 48 px). En vertical, elle perd au contraire environ 90 px de haut (188 × 554 au lieu de 188 × 643), car l'icône de classe ne descend plus le long de la liste (voir plus bas). La taille exacte s'affiche dans la page Affichage et dans l'assistant.

### Overlay : l'icône de classe ne bouge plus

Dans les 4 sens de défilement, l'overlay reste accroché à un coin fixe et l'icône de classe ne bouge plus : le dernier sort arrive toujours juste à côté d'elle et la liste défile dans l'autre sens. En vertical **haut → bas**, le dernier sort est en haut et les plus anciens descendent ; en **bas → haut**, tout l'overlay est accroché en bas, le dernier sort aussi, avec le compteur, les soins et l'armure empilés au-dessus de l'icône. Le « +N » de chaque coup descend sous le compteur en horizontal, et monte à côté de lui en vertical.

### Affichage tête haute : nouvelle barre de contrôle

- Au-dessus de l'overlay (en dessous en vertical bas → haut), une petite barre réunit tout ce qui se clique (verticale quand l'overlay est vertical) : une **poignée** pour déplacer la fenêtre en la faisant glisser, **Tour / Combat** pour le compteur, et **Récap**. Le reste de la fenêtre laisse toujours passer les clics vers Wakfu.
- La fenêtre prend toute seule la bonne taille selon tes réglages d'affichage, avec de la marge, pour que rien ne soit jamais coupé. Le mode « Déplacer / redimensionner » des réglages disparaît.

### Assistant : mode streamer ou mode joueur

- L'assistant de premier lancement te demande maintenant comment tu utilises l'appli. En **mode streamer**, il t'aide à ajouter l'overlay dans OBS, comme avant. En **mode joueur**, il active l'affichage tête haute et te montre comment t'en servir.
- Ce tuto de l'affichage tête haute reste disponible avec le bouton **Tuto**, à côté de son interrupteur dans la page Affichage.

### Corrections et sécurité

- Quand Wakfu recrée son fichier de log, l'appli s'en rend compte même si le nouveau fichier est déjà plus long que l'ancien : avant, elle pouvait rater des sorts.
- Le serveur local de l'overlay ne répond plus qu'à OBS et à l'appli : une page web ouverte dans ton navigateur ne peut plus lire tes sorts ni actionner les boutons de l'affichage tête haute.
- Une position enregistrée invalide pour l'affichage tête haute est ignorée au lieu de donner une fenêtre de taille aberrante.
- Mise à jour de composants de l'appli qui corrige des failles de sécurité connues.

### Nouveau : fenêtre des nouveautés

Après chaque mise à jour, une petite fenêtre présente ce qui a changé, à l'ouverture des réglages. Tu peux la rouvrir quand tu veux avec **Nouveautés et historique** en bas des réglages (ou en cliquant sur le numéro de version), ou depuis **Nouveautés** dans le menu de l'icône de l'appli. **Voir tout l'historique des versions** affiche le changelog complet.

Dans OBS, pense à actualiser la source navigateur après la mise à jour.

## v2.2.0

### Nouveau : compteur de dégâts du tour ou du combat

Le compteur de dégâts peut maintenant afficher, au choix, les dégâts **du tour** (comme avant) ou le cumul **du combat** pour chaque héros.

- Choisis le mode dans la page Affichage, sous **Compteur de dégâts** (« Du tour » / « Du combat »). L'étiquette du compteur indique « Tour » ou « Combat ».
- En mode combat, chaque héros garde son propre total, invocations comprises, et repart de zéro au combat suivant.
- Dans l'**affichage tête haute**, un petit interrupteur sous le compteur permet de basculer d'un clic sans quitter le jeu. C'est le seul endroit de la fenêtre qui capte la souris : le reste laisse toujours passer les clics vers Wakfu. Le choix est retenu et s'applique aussi à OBS.

### Corrections

- Les icônes ne clignotent plus quand on change un réglage d'affichage qui ne touche pas à la liste des sorts.

Dans OBS, pense à actualiser la source navigateur après la mise à jour.

## v2.1.1

### Corrections de l'icône de classe

- **Plus de clignotement** : l'icône de classe était redessinée à chaque sort lancé et à chaque sort qui disparaissait, ce qui la faisait sauter. Elle reste maintenant parfaitement stable tant que le même héros joue.
- **Animation d'apparition au bon moment** : elle ne se joue plus qu'au premier sort de chaque tour (y compris quand le même héros enchaîne un nouveau tour), et plus à chaque sort.
- **Disparition en douceur** : quand tous les sorts ont disparu, l'icône de classe et le compteur de dégâts s'effacent en même temps que le dernier sort, au lieu de disparaître d'un coup.
- **Icônes plus réactives** : depuis la 2.0, les icônes étaient retéléchargées à chaque affichage, ce qui pouvait les faire apparaître en retard. Elles sont de nouveau gardées en mémoire.

Ces corrections s'appliquent à OBS comme à l'affichage tête haute. Dans OBS, pense à actualiser la source navigateur après la mise à jour.

## v2.1.0

### Nouveau : affichage tête haute

L'overlay peut maintenant s'afficher directement par-dessus Wakfu, sans OBS : pratique si tu ne streames pas.

- Active **Affichage tête haute** dans la page Affichage, ou d'un clic droit sur l'icône de l'appli dans la zone de notification.
- La fenêtre est transparente et laisse passer les clics : tu joues normalement.
- Par défaut, elle ne s'affiche que quand une fenêtre Wakfu est au premier plan, et se cache dès que tu passes sur autre chose (désactivable).
- **Déplacer / redimensionner** pour la placer où tu veux, puis **Verrouiller la position** : elle s'en souvient au prochain lancement.

Wakfu doit être en fenêtré ou en plein écran fenêtré : en plein écran exclusif, aucune fenêtre ne peut s'afficher par-dessus le jeu.
