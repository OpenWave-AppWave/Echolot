<?php
/**
 * Leaves nothing behind: the tables, the options, the schedule and the loader go.
 *
 * @package echolot-logs
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

$echolot_logs_clear = function () {
	global $wpdb;
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery
	$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'echolot_visits' ) );
	delete_option( 'echolot_logs' );
	delete_option( 'echolot_logs_state' );
	wp_clear_scheduled_hook( 'echolot_logs_send' );
};
if ( is_multisite() ) {
	foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $echolot_logs_id ) {
		switch_to_blog( $echolot_logs_id );
		$echolot_logs_clear();
		restore_current_blog();
	}
} else {
	$echolot_logs_clear();
}
wp_delete_file( WPMU_PLUGIN_DIR . '/echolot-logs-loader.php' );
