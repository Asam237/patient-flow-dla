# Radiologie & Laboratoire — Guide de mise en route

Ce guide explique comment lancer et utiliser les postes **Radiologie** (`/radiology`)
et **Laboratoire** (`/laboratory`) du système de gestion de file d'attente.

> Pour la configuration Firebase complète (règles, premier admin), voir
> [`FIREBASE_SETUP.md`](./FIREBASE_SETUP.md). Ce document ne reprend que ce qui
> concerne les étapes Radiologie et Laboratoire.

---

## 1. Le parcours patient en bref

Chaque ticket traverse les étapes **dans l'ordre**, sans saut possible :

```
Enregistrement (Box A/B)  →  Radiologie  →  Laboratoire  →  Parcours terminé
```

- Un ticket n'est actif que dans **une seule** étape à la fois (champ `stage`).
- Un ticket arrive en Radiologie **uniquement** quand l'enregistrement est terminé :
  - soit le box clique sur **« Terminer Axx → Radiologie »** (`/assistant`),
  - soit le box appelle le client suivant (le ticket précédent est clos et
    transféré automatiquement).
- Terminer en Radiologie envoie le ticket dans la file du Laboratoire.
- Terminer au Laboratoire clôt le parcours (`stage = done`).

Ordre d'appel dans chaque étape :
1. les tickets **prioritaires** d'abord (le premier mis en priorité passe en premier) ;
2. puis par **ordre d'arrivée dans l'étape** (et non par numéro : un `B05` sorti
   de l'enregistrement avant un `A40` passe avant lui).

---

## 2. Prérequis

- **Node.js 18+** et npm
- Un projet Firebase avec **Authentication (Email/Password)** et **Firestore**
  configurés (voir `FIREBASE_SETUP.md`)
- Un compte **admin** déjà créé (étape 6 de `FIREBASE_SETUP.md`)

Aucune nouvelle règle Firestore, aucun index composite et aucune migration de
données ne sont nécessaires pour la Radiologie et le Laboratoire : les règles
existantes sur `queue_numbers` (lecture publique, écriture authentifiée)
suffisent.

---

## 3. Lancer l'application

```bash
# 1. Installer les dépendances
npm install

# 2. (Optionnel) Configurer Firebase via les variables d'environnement
cp .env.example .env.local
#    puis remplir les NEXT_PUBLIC_FIREBASE_* de votre projet

# 3. Démarrer en développement
npm run dev
```

L'application est disponible sur <http://localhost:3000>.

> `lib/firebase.ts` contient une configuration de secours codée en dur : sans
> `.env.local`, l'application se connecte à ce projet Firebase par défaut.
> Vérifiez bien sur quel projet vous travaillez avant de créer des comptes.

### Production

```bash
npm run build
npm run start
```

Le déploiement est configuré pour Netlify (`netlify.toml`) : les pages
`/radiology` et `/laboratory` sont déployées avec le reste de l'application,
sans configuration supplémentaire.

### Vérifications utiles

```bash
npm run typecheck   # vérification TypeScript
npm run lint        # ESLint
```

---

## 4. Créer les comptes des postes

Les postes Radiologie et Laboratoire utilisent des comptes dédiés, créés par
l'**admin** (le rôle `dispatching` n'a pas accès à cette section).

1. Se connecter sur `/login` avec le compte admin → redirection vers `/admin`.
2. Section **Team Management** → bouton **New Account**.
3. Dans **Account Role**, choisir **Radiologie** ou **Laboratoire**.
4. Renseigner :
   - **Full Name** : le nom du poste **avec son numéro**, par exemple
     `Radio 1`, `Radio 2`, `Labo 1`…
   - **Email Address** et **Security Password** (6 caractères minimum).
5. Valider. Le compte apparaît dans la colonne **Radiologie** ou
   **Laboratoire** de l'équipe.

> ⚠️ **Le numéro de poste est lu dans le nom du compte.** Tous les chiffres
> du nom sont extraits : `Radio 2` ⇒ « poste numéro 2 ». Évitez donc les noms
> contenant d'autres chiffres (ex. `Radio 2 - Salle 105` donnerait `2105`).
> Sans chiffre, l'écran public n'affiche pas de numéro de poste.

Le bloc (A/B) et le numéro de départ ne concernent que les box
d'enregistrement : ces champs ne sont pas proposés pour ces rôles.

Pour modifier un compte (nom, rôle, activation), utiliser l'action
d'édition dans la liste de l'équipe.

---

## 5. Se connecter à un poste

1. Ouvrir `/login` sur le poste de travail.
2. Se connecter avec le compte Radiologie ou Laboratoire.
3. Redirection automatique :
   - rôle `radiology` → `/radiology`
   - rôle `laboratory` → `/laboratory`

Accès autorisés :

| Page          | Rôles autorisés           |
|---------------|---------------------------|
| `/radiology`  | `radiology`, `admin`      |
| `/laboratory` | `laboratory`, `admin`     |

Tout autre utilisateur (ou un visiteur non connecté) est renvoyé vers `/login`.

---

## 6. Utiliser le poste (Radiologie ou Laboratoire)

Les deux pages partagent la même interface (`components/stage-workstation.tsx`),
en orange pour la Radiologie et en vert pour le Laboratoire.

### Cycle normal d'un patient

| Étape | Action à l'écran | Effet |
|------|------------------|-------|
| 1 | **Appeler le patient suivant** | Le premier ticket de la file est attribué à votre poste et annoncé sur l'écran public. |
| 2 | **Patient présent — démarrer** | Le ticket passe « En cours » (début du chronométrage de la prise en charge). |
| 3 | **Terminer → Laboratoire** (Radiologie) / **Terminer le parcours** (Laboratoire) | Le passage est clos et le ticket est transféré à l'étape suivante, de façon atomique. |

### Autres actions

- **Rappeler** : relance l'annonce sur l'écran public (sonore et visuelle).
- **Absent — remettre en file** : libère le poste ; le ticket repart **en fin de
  file** de l'étape (une priorité éventuelle est conservée).
- **Appeler un ticket précis** : bouton d'appel sur une ligne de la file
  d'attente. Si un autre poste l'a pris au même moment, le poste reçoit
  automatiquement le suivant (un message l'indique).
- **Priorité** : mettre / retirer en priorité un ticket **en attente** de la
  file de l'étape.

### Règles à connaître

- Un poste ne gère **qu'un ticket à la fois** : il faut terminer ou déclarer
  absent le ticket en cours avant d'en appeler un autre.
- On peut **terminer directement** un ticket appelé, sans passer par
  « démarrer ».
- Le panneau **Autres postes** montre les tickets en cours aux autres postes
  de la même étape ; l'**historique** affiche les 15 derniers passages terminés.
- Le bouton **écran** ouvre l'affichage public `/display` dans un nouvel onglet.

---

## 7. Écran public (`/display`)

L'écran `/display` (sans authentification) affiche les quatre zones :
Enregistrement Bloc A, Bloc B, **Radiologie** et **Laboratoire**.

À chaque appel ou rappel depuis un poste, l'écran annonce en français puis en anglais :

> « Numéro A12, veuillez vous rendre en radiologie, poste numéro 2 »
> « Ticket number A12, please proceed to radiology, station number 2 »

Conseils :
- Ouvrir `/display` sur le téléviseur de la salle d'attente et cliquer sur
  **« Lancer l'affichage »** : ce clic active les annonces vocales (les
  navigateurs bloquent la synthèse vocale tant que l'utilisateur n'a pas
  interagi avec la page). À refaire après chaque rechargement de la page.
- Utiliser Chrome ou Edge en plein écran (F11).

---

## 8. Supervision par l'admin

Sur `/admin`, le panneau **« Parcours patient — Radiologie & Laboratoire »**
affiche en temps réel, pour chaque étape :
- les tickets en cours par poste,
- le prochain ticket et le nombre de tickets en attente,
- le nombre de parcours terminés.

La **réinitialisation de la file** (Reset) vide **toutes** les files :
enregistrement (blocs A et B), radiologie et laboratoire. Les statistiques
sont conservées (archivées dans `queue_history`).

---

## 9. Données Firestore concernées

Tout se passe dans la collection `queue_numbers`, sur le document du ticket :

```
stage: 'registration' | 'radiology' | 'laboratory' | 'done'
radiology:  StageProgress | null
laboratory: StageProgress | null
journeyCompletedAt: Timestamp | null

StageProgress {
  status: 'waiting' | 'called' | 'in_progress' | 'completed'
  queuedAt, calledAt, startedAt, completedAt: Timestamp | null
  operatorId, operatorName: string | null
  priorityAt: Timestamp | null
  serviceDurationSeconds: number | null
}
```

Les tickets créés avant l'ajout de ces étapes (sans champ `stage`) sont
interprétés à la lecture : s'ils étaient déjà terminés à l'enregistrement, ils
sont considérés comme sortis du circuit et **n'arrivent pas** en Radiologie.

Fichiers de code utiles :

| Fichier | Rôle |
|---------|------|
| `app/radiology/page.tsx`, `app/laboratory/page.tsx` | Pages des postes |
| `components/stage-workstation.tsx` | Interface commune des postes |
| `lib/stages.ts` | Helpers purs : étapes, ordre d'appel, libellés |
| `lib/stage-service.ts` | Transactions Firestore (appel, rappel, démarrage, fin, absence, priorité) |
| `lib/utils.ts` (`getHomePath`) | Redirection par rôle |

---

## 10. Dépannage

| Symptôme | Cause probable / solution |
|----------|---------------------------|
| Redirection en boucle vers `/login` | Le compte n'a pas le rôle `radiology` / `laboratory` (ou `admin`) dans `users/{uid}`, ou le profil Firestore est absent. Vérifier le champ `role`. |
| La file Radiologie reste vide | Les box n'ont pas terminé l'enregistrement. Le ticket doit être « Terminé » côté `/assistant` pour arriver en Radiologie. |
| « Terminez d'abord le ticket … en cours à votre poste » | Le poste a déjà un ticket : le terminer ou le déclarer absent. |
| « Aucun ticket en attente en Radiologie/Laboratoire » | La file de l'étape est vide (ou le dernier ticket vient d'être pris par un autre poste). |
| « Ticket déjà appelé par un autre poste » | Deux postes ont cliqué en même temps : le système vous a attribué le ticket suivant. |
| Pas de numéro de poste à l'écran / dans l'annonce | Le nom du compte ne contient pas de chiffre : le renommer (ex. `Radio 1`). |
| Pas d'annonce vocale | Cliquer sur « Lancer l'affichage » sur `/display` ; vérifier le son du téléviseur et la présence d'une voix française dans le navigateur. |
| Erreur `permission-denied` | Règles Firestore non à jour : recopier celles de `FIREBASE_SETUP.md`. |

---

## 11. Checklist de démarrage rapide

- [ ] `npm install` puis `npm run dev` (ou build + start en production)
- [ ] Connexion admin sur `/login`
- [ ] Création des comptes `Radio 1`, `Radio 2`… (rôle **Radiologie**)
- [ ] Création des comptes `Labo 1`, `Labo 2`… (rôle **Laboratoire**)
- [ ] Connexion de chaque poste sur `/login` → arrivée sur `/radiology` ou `/laboratory`
- [ ] Ouverture de `/display` sur l'écran de la salle d'attente + clic sur « Lancer l'affichage »
- [ ] Test complet : ajouter un ticket → l'appeler et le terminer dans un box →
      l'appeler et le terminer en Radiologie → l'appeler et le terminer au Laboratoire
