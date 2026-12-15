/**
 * ╔══════════════════════════════════════════════════════════════════════╗
 * ║  CONTENU D'EXEMPLE — DÉMONSTRATION UNIQUEMENT                        ║
 * ║  Notifications affichées dans le centre de notifications.            ║
 * ║  Elles décrivent honnêtement l'état de cet aperçu de l'interface.    ║
 * ╚══════════════════════════════════════════════════════════════════════╝
 */

const MINUTE = 60_000;

/**
 * Notifications d'exemple.
 * `app` renvoie à une application du registre (icône + nom) ; à défaut,
 * `glyph` / `colors` / `source` décrivent l'émetteur.
 * @param {Date} [now]
 */
export function createDemoNotifications(now = new Date()) {
  const at = (minutesAgo) => new Date(now.getTime() - minutesAgo * MINUTE);
  return [
    {
      id: 'welcome',
      source: 'Evolve',
      glyph: 'planet',
      colors: ['#e2c6ff', '#7c3aed'],
      title: 'Bienvenue dans Evolve',
      body: "Vous utilisez un aperçu de l'interface graphique : bureau, fenêtres, menus et animations.",
      time: at(1),
    },
    {
      id: 'widgets',
      app: 'monitor',
      title: 'Widgets matériels en mode démo',
      body: 'Les valeurs CPU, RAM et GPU affichées sont simulées. Les mesures réelles arriveront plus tard.',
      time: at(9),
    },
    {
      id: 'explorer',
      app: 'explorer',
      title: 'Explorateur en lecture seule',
      body: "Dans l'application Windows, l'explorateur affiche vos vrais dossiers sans rien modifier. Les fichiers recommandés du menu Démarrer restent fictifs.",
      time: at(27),
    },
    {
      id: 'settings',
      app: 'settings',
      title: 'Paramètres rapides de Windows',
      body: "Wi-Fi, Bluetooth, mode avion, économie d'énergie et « Ne pas déranger » agissent sur Windows à votre demande. L'éclairage nocturne, la luminosité et le volume restent propres à Evolve.",
      time: at(64),
    },
  ];
}
