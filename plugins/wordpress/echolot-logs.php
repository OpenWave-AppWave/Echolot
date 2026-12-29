<?php
/**
 * Plugin Name:       Echolot bot logs
 * Description:       Tells Echolot which bots of search engines and AI assistants visit this website. A visit of a person is never stored or sent.
 * Version:           0.0.0
 * Requires at least: 6.2
 * Requires PHP:      7.4
 * Author:            Echolot
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       echolot-logs
 *
 * @package echolot-logs
 */

namespace Echolot\Logs;

defined( 'ABSPATH' ) || exit;

require_once __DIR__ . '/record.php';

/** Starts the recording before other plugins, so that it also sees what they refuse. Where the folder is closed, it starts with them. */
const LOADER = WPMU_PLUGIN_DIR . '/echolot-logs-loader.php';

function switch_on(): void {
	$settings = settings();
	if ( ! empty( $settings['off'] ) ) {
		update_option( SETTINGS, array( 'off' => false ) + $settings );
	}
	if ( ! wp_next_scheduled( EVENT ) ) {
		wp_schedule_event( time(), 'echolot_logs', EVENT );
	}
}

function activate( bool $network_wide ): void {
	if ( wp_mkdir_p( WPMU_PLUGIN_DIR ) && wp_is_writable( WPMU_PLUGIN_DIR ) ) {
		file_put_contents( LOADER, "<?php\n// Starts the plugin \"Echolot bot logs\" before the others. It goes away with that plugin.\n\$echolot_logs_file = WP_PLUGIN_DIR . '/" . basename( __DIR__ ) . "/record.php';\nif ( is_readable( \$echolot_logs_file ) ) {\n\trequire_once \$echolot_logs_file;\n}\n" );
	}
	on_each_site( $network_wide, __NAMESPACE__ . '\switch_on' );
}

function deactivate( bool $network_wide ): void {
	on_each_site(
		$network_wide,
		function () {
			wp_clear_scheduled_hook( EVENT );
			$settings = (array) get_option( SETTINGS, array() );
			if ( $settings ) {
				update_option( SETTINGS, array( 'off' => true ) + $settings );
			}
		}
	);
	if ( ! is_multisite() || $network_wide ) {
		wp_delete_file( LOADER );
	}
}

function on_each_site( bool $network_wide, callable $what ): void {
	if ( ! $network_wide || ! is_multisite() ) {
		$what();
		return;
	}
	foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $id ) {
		switch_to_blog( $id );
		$what();
		restore_current_blog();
	}
}

register_activation_hook( __FILE__, __NAMESPACE__ . '\activate' );
register_deactivation_hook( __FILE__, __NAMESPACE__ . '\deactivate' );
add_action( EVENT, __NAMESPACE__ . '\send' );
add_filter(
	'cron_schedules',
	function ( $all ) {
		$all['echolot_logs'] = array(
			'interval' => 600,
			'display'  => 'Echolot',
		);
		return $all;
	}
);
if ( is_admin() ) {
	// A newer copy, or a new site of a network, is connected without being switched on again.
	add_action( 'admin_init', __NAMESPACE__ . '\switch_on' );
	require_once __DIR__ . '/admin.php';
}
