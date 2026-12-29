<?php
/**
 * The page of the plugin: whether it works, what went last, and what hides visits from it.
 *
 * @package echolot-logs
 */

namespace Echolot\Logs;

defined( 'ABSPATH' ) || exit;

const PAGE = 'echolot-logs';

/** Two languages, as in Echolot itself, so no file of translations is needed. */
function say( string $en, string $pl ): string {
	return 0 === strpos( get_user_locale(), 'pl' ) ? $pl : $en;
}

/** Why nothing arrives, and what to do. Null while it works or was never tried. */
function trouble( array $settings, array $state ): ?string {
	$answer = $state['answer'] ?? null;
	if ( empty( $settings['token'] ) ) {
		return say( 'This copy of the plugin belongs to another website. Download it in Echolot for this one.', 'Ta kopia wtyczki należy do innej strony. Pobierz w Echolocie wtyczkę dla tej strony.' );
	}
	// A batch that could not be read is dropped, and the next ones go: a warning, not a failure.
	if ( null === $answer || in_array( $answer, array( 400, 413 ), true ) || ( is_int( $answer ) && $answer >= 200 && $answer < 300 ) ) {
		return null;
	}
	if ( 401 === $answer ) {
		return say( 'Echolot no longer takes this token. Download the plugin there again and install it over this one.', 'Echolot nie przyjmuje już tego tokenu. Pobierz tam wtyczkę jeszcze raz i zainstaluj ją w miejsce tej.' );
	}
	if ( 'not_https' === $answer ) {
		return say( 'The address of Echolot has no HTTPS, so the plugin sends nothing.', 'Adres Echolota nie ma HTTPS, dlatego wtyczka niczego nie wysyła.' );
	}
	if ( 'not_kept' === $answer ) {
		return say( 'WordPress cannot store the visits. Its database user needs the rights CREATE, INSERT and DELETE, and the database must not be full. The plugin tries again every few minutes.', 'WordPress nie może zapisać wizyt. Użytkownik bazy danych potrzebuje praw CREATE, INSERT i DELETE, a baza nie może być pełna. Wtyczka próbuje znowu co kilka minut.' );
	}
	if ( is_int( $answer ) ) {
		/* translators: %d: status of the answer. */
		return sprintf( say( 'Echolot answered with an error (%d). The plugin keeps the visits and tries again.', 'Echolot odpowiedział błędem (%d). Wtyczka trzyma wizyty i spróbuje znowu.' ), $answer );
	}
	/* translators: 1: address, 2: what the server said. */
	return sprintf( say( 'This server could not reach %1$s. Ask the hosting to allow it. Its words: %2$s', 'Ten serwer nie połączył się z %1$s. Poproś hosting o zgodę na to połączenie. Treść błędu: %2$s' ), wp_parse_url( $settings['url'], PHP_URL_HOST ), $answer );
}

/** Whether any of these plugins is switched on. Its name, or null. */
function active_of( array $names ): ?string {
	$active = array_merge( (array) get_option( 'active_plugins', array() ), array_keys( (array) get_site_option( 'active_sitewide_plugins', array() ) ) );
	foreach ( $active as $file ) {
		$folder = strtok( (string) $file, '/' );
		if ( isset( $names[ $folder ] ) ) {
			return $names[ $folder ];
		}
	}
	return null;
}

/** What keeps finished pages here, so that a visit never reaches this plugin. */
function page_cache(): ?string {
	$known = active_of(
		array(
			'wp-rocket'        => 'WP Rocket',
			'litespeed-cache'  => 'LiteSpeed Cache',
			'w3-total-cache'   => 'W3 Total Cache',
			'wp-super-cache'   => 'WP Super Cache',
			'wp-fastest-cache' => 'WP Fastest Cache',
			'cache-enabler'    => 'Cache Enabler',
			'sg-cachepress'    => 'SiteGround Optimizer',
			'breeze'           => 'Breeze',
			'hummingbird-performance' => 'Hummingbird',
			'cloudflare'       => 'Cloudflare',
		)
	);
	if ( $known ) {
		return $known;
	}
	foreach ( array( 'WPE_APIKEY' => 'WP Engine', 'KINSTAMU_VERSION' => 'Kinsta', 'PANTHEON_ENVIRONMENT' => 'Pantheon' ) as $sign => $name ) {
		if ( defined( $sign ) ) {
			return $name;
		}
	}
	return ( defined( 'WP_CACHE' ) && WP_CACHE ) || file_exists( WP_CONTENT_DIR . '/advanced-cache.php' ) ? 'advanced-cache.php' : null;
}

function warnings(): array {
	$cache    = page_cache();
	$security = active_of(
		array(
			'wordfence'                       => 'Wordfence',
			'better-wp-security'              => 'Solid Security',
			'all-in-one-wp-security-and-firewall' => 'All-In-One Security',
			'sucuri-scanner'                  => 'Sucuri',
			'wp-cerber'                       => 'WP Cerber',
			'ninjafirewall'                   => 'NinjaFirewall',
		)
	);
	return array_filter(
		array(
			$cache
				/* translators: %s: name of the cache. */
				? sprintf( say( 'The numbers are a lower bound: %s gives finished pages without this plugin, so it does not see every visit. For the whole picture, give Echolot the access log of the hosting instead of this plugin.', 'Liczby są dolną granicą: %s podaje gotowe strony z pominięciem tej wtyczki, więc nie widzi ona każdej wizyty. Pełny obraz da log dostępu z hostingu wczytany w Echolocie zamiast tej wtyczki.' ), $cache )
				: say( 'No page cache was found. If the hosting has one of its own, the numbers are a lower bound.', 'Nie znaleziono pamięci podręcznej stron. Jeśli hosting ma własną, liczby są dolną granicą.' ),
			/* translators: %s: name of the plugin. */
			$security ? sprintf( say( '%s may stop bots before this plugin sees them. Check there that bots of search engines and assistants are allowed.', '%s może zatrzymać boty, zanim zobaczy je ta wtyczka. Sprawdź tam, czy boty wyszukiwarek i asystentów są dopuszczone.' ), $security ) : null,
			defined( 'DISABLE_WP_CRON' ) && DISABLE_WP_CRON ? say( 'The clock of WordPress (WP-Cron) is off. Visits then go with the next visit of a bot.', 'Zegar WordPressa (WP-Cron) jest wyłączony. Wizyty pójdą wtedy razem z następną wizytą bota.' ) : null,
			file_exists( LOADER ) ? null : say( 'The folder mu-plugins is closed for writing, so the plugin starts with the others. It may miss visits that another plugin refuses.', 'Folder mu-plugins jest zamknięty do zapisu, więc wtyczka startuje razem z innymi. Może nie zobaczyć wizyt, które odrzuci inna wtyczka.' ),
		)
	);
}

add_action(
	'admin_menu',
	function () {
		add_options_page( 'Echolot', 'Echolot', 'manage_options', PAGE, __NAMESPACE__ . '\show_page' );
	}
);
add_filter(
	'plugin_action_links_' . plugin_basename( __DIR__ . '/echolot-logs.php' ),
	function ( $links ) {
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'options-general.php?page=' . PAGE ) ) . '">' . esc_html( say( 'Status', 'Stan' ) ) . '</a>' );
		return $links;
	}
);
// Where plugins are looked at, a broken connection is said too.
add_action(
	'admin_notices',
	function () {
		$screen  = get_current_screen();
		$trouble = $screen && 'plugins' === $screen->id && current_user_can( 'manage_options' ) ? trouble( settings(), (array) get_option( STATE, array() ) ) : null;
		if ( $trouble ) {
			echo '<div class="notice notice-error"><p><strong>Echolot:</strong> ' . esc_html( $trouble ) . '</p></div>';
		}
	}
);
add_action(
	'admin_post_echolot_logs_test',
	function () {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( '', '', array( 'response' => 403 ) );
		}
		check_admin_referer( 'echolot_logs_test' );
		send();
		wp_safe_redirect( admin_url( 'options-general.php?page=' . PAGE ) );
		exit;
	}
);

function show_page(): void {
	global $wpdb;
	$settings = settings();
	$state    = (array) get_option( STATE, array() );
	$trouble  = trouble( $settings, $state );
	$none     = say( 'no data', 'brak danych' );
	$when     = function ( string $time ) {
		return wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) strtotime( $time ) );
	};
	// Without a token there is no table yet.
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery
	list( $waiting, $newest ) = empty( $settings['token'] ) ? array( 0, null ) : $wpdb->get_row( $wpdb->prepare( 'SELECT COUNT(*), (SELECT line FROM %i ORDER BY id DESC LIMIT 1) FROM %i', table(), table() ), ARRAY_N ) ?? array( 0, null );
	$last    = explode( "\t", $newest ?? $state['bot'] ?? '' );
	$config  = config();
	$bot     = isset( $last[10], $config['bots'] ) && preg_match( $config['bots'], $last[10], $found ) ? $found[1] . ', ' . $last[6] . ', ' . $when( $last[1] ) : $none;
	$facts   = array(
		say( 'State', 'Stan' )            => $trouble ? say( 'Does not work', 'Nie działa' ) : ( empty( $state['sent'] ) ? say( 'Waits for the first call', 'Czeka na pierwsze połączenie' ) : say( 'Works', 'Działa' ) ),
		say( 'Last sent', 'Ostatnia wysyłka' ) => empty( $state['sent'] ) ? $none : $when( '@' . $state['sent'] ),
		say( 'Last bot', 'Ostatni bot' )  => $bot,
		say( 'Visits that wait', 'Wizyty do wysłania' ) => number_format_i18n( $waiting ) . ( $waiting >= MOST_WAITING ? '. ' . say( 'This is the limit: newer visits are not kept.', 'To limit: nowszych wizyt wtyczka nie zapisuje.' ) : '' ),
	);
	echo '<div class="wrap"><h1>Echolot</h1><p>' . esc_html( say( 'Only visits of bots are stored and sent. Visits of people never are.', 'Zapisywane i wysyłane są tylko wizyty botów, wizyty ludzi nigdy.' ) ) . '</p>';
	if ( $trouble ) {
		echo '<div class="notice notice-error inline"><p>' . esc_html( $trouble ) . '</p></div>';
	}
	if ( ! $trouble && in_array( $state['answer'] ?? 0, array( 400, 413 ), true ) ) {
		echo '<div class="notice notice-warning inline"><p>' . esc_html( say( 'Echolot could not read the last batch of visits, so it was dropped. The next ones are sent as usual.', 'Echolot nie odczytał ostatniej paczki wizyt, więc przepadła. Następne idą jak zwykle.' ) ) . '</p></div>';
	}
	echo '<table class="form-table" role="presentation"><tbody>';
	foreach ( $facts as $name => $value ) {
		echo '<tr><th scope="row">' . esc_html( $name ) . '</th><td>' . esc_html( $value ) . '</td></tr>';
	}
	echo '</tbody></table><form method="post" action="' . esc_url( admin_url( 'admin-post.php' ) ) . '"><input type="hidden" name="action" value="echolot_logs_test">';
	wp_nonce_field( 'echolot_logs_test' );
	submit_button( say( 'Send a test', 'Wyślij test' ), 'secondary' );
	echo '</form><h2>' . esc_html( say( 'What it may not see', 'Czego może nie widzieć' ) ) . '</h2>';
	foreach ( warnings() as $warning ) {
		echo '<p>' . esc_html( $warning ) . '</p>';
	}
	echo '</div>';
}
