<?php
/**
 * The part that runs on every request, as early as it can. For a visit of a person it does one regular expression.
 *
 * @package echolot-logs
 */

namespace Echolot\Logs;

defined( 'ABSPATH' ) || exit;

const SETTINGS = 'echolot_logs';
const STATE    = 'echolot_logs_state';
const EVENT    = 'echolot_logs_send';
/** Visits that wait at most, so that a long break of Echolot fills nobody's database. */
const MOST_WAITING = 5000;
const MOST_AT_ONCE = 500;
/** A batch goes when so many wait, or when the last try is so old. */
const ENOUGH  = 100;
const SECONDS = 60;

/** What Echolot wrote into this copy of the plugin. */
function config(): array {
	static $config = null;
	if ( null === $config ) {
		$file   = __DIR__ . '/config.php';
		$config = is_readable( $file ) ? (array) require $file : array();
	}
	return $config;
}

/** In a network each site has a token of its own, and the copy belongs to the site whose address it names. */
function is_ours( array $config ): bool {
	if ( ! is_multisite() ) {
		return true;
	}
	foreach ( $config['hosts'] as $host ) {
		$site = get_site_by_path( $host, trailingslashit( $config['path'] ) );
		if ( $site ) {
			return (int) $site->blog_id === get_current_blog_id();
		}
	}
	return false;
}

/** The connection of this site: address, token and key. Empty without one. A newer copy of the plugin replaces it. */
function settings(): array {
	$kept   = (array) get_option( SETTINGS, array() );
	$config = config();
	if ( $config && ( $kept['token'] ?? '' ) !== $config['token'] && is_ours( $config ) ) {
		global $wpdb;
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->query( $wpdb->prepare( 'CREATE TABLE IF NOT EXISTS %i (id bigint unsigned NOT NULL AUTO_INCREMENT PRIMARY KEY, line text NOT NULL) CHARACTER SET utf8mb4', table() ) );
		$kept = array(
			'url'   => $config['url'],
			'token' => $config['token'],
			'key'   => $config['key'],
			'off'   => ! empty( $kept['off'] ),
		);
		update_option( SETTINGS, $kept );
		delete_option( STATE );
	}
	return $kept;
}

function table(): string {
	global $wpdb;
	return $wpdb->prefix . 'echolot_visits';
}

function server( string $name ): string {
	// Kept as it came: the line is cleaned as a whole, and nothing of it is ever printed.
	// phpcs:ignore WordPress.Security.ValidatedSanitizedInput
	return isset( $_SERVER[ $name ] ) && is_string( $_SERVER[ $name ] ) ? wp_unslash( $_SERVER[ $name ] ) : '';
}

function start(): void {
	static $started = false;
	$config = config();
	if ( $started || ! $config || 'cli' === PHP_SAPI ) {
		return;
	}
	$started = true;
	if ( preg_match( $config['bots'], server( 'HTTP_USER_AGENT' ) ) ) {
		$at = gmdate( 'Y-m-d\TH:i:s\Z' );
		// Registered again at the end, so that it comes after everything WordPress still has to send.
		register_shutdown_function(
			function () use ( $at ) {
				register_shutdown_function( __NAMESPACE__ . '\record', $at );
			}
		);
	}
	// The file that proves to IndexNow whose website this is.
	if ( preg_match( '~^/([a-zA-Z0-9-]{8,128})\.txt(?:\?|$)~D', server( 'REQUEST_URI' ), $asked ) ) {
		$settings = settings();
		if ( empty( $settings['off'] ) && ( $settings['key'] ?? '' ) === $asked[1] ) {
			status_header( 200 );
			header( 'Content-Type: text/plain; charset=utf-8' );
			header( 'X-Content-Type-Options: nosniff' );
			echo esc_html( $settings['key'] );
			exit;
		}
	}
}

/** An address without its query; only utm_source stays. */
function without_query( string $address ): string {
	return strtok( $address, '?' ) . ( preg_match( '/[?&](utm_source=[\w.-]+)/', $address, $found ) ? '?' . $found[1] : '' );
}

/** Stores one visit of a bot with the status it was given in the end, and sends what waits when it is time. */
function record( string $at ): void {
	global $wpdb;
	$settings = settings();
	if ( empty( $settings['token'] ) || ! empty( $settings['off'] ) ) {
		return;
	}
	$wpdb->suppress_errors( true );
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery
	$waiting = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT COUNT(*) FROM %i', table() ) );
	if ( $waiting < MOST_WAITING ) {
		$parts = array( 'b1', $at, server( 'HTTP_HOST' ), server( 'REMOTE_ADDR' ), substr( server( 'HTTP_X_FORWARDED_FOR' ), -1000 ), server( 'REQUEST_METHOD' ), without_query( server( 'REQUEST_URI' ) ), (string) http_response_code(), '', '', server( 'HTTP_USER_AGENT' ) );
		$clean = array_map(
			function ( $part ) {
				$part = substr( (string) preg_replace( '/[\x00-\x1f\x7f]/', ' ', $part ), 0, 1000 );
				return '' === $part ? '-' : wp_check_invalid_utf8( $part, true );
			},
			$parts
		);
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery
		$wpdb->insert( table(), array( 'line' => implode( "\t", $clean ) ) );
	}
	$state = (array) get_option( STATE, array() );
	if ( $waiting + 1 >= ENOUGH || time() - ( $state['tried'] ?? 0 ) >= SECONDS ) {
		// The bot has its page; what comes now keeps nobody waiting.
		foreach ( array( 'fastcgi_finish_request', 'litespeed_finish_request' ) as $finish ) {
			if ( function_exists( $finish ) ) {
				$finish();
				break;
			}
		}
		send();
	}
}

/** Sends what waits. With nothing it only says that this website works. Visits stay until Echolot took them. */
function send(): void {
	global $wpdb;
	$settings = settings();
	if ( empty( $settings['token'] ) || ! empty( $settings['off'] ) ) {
		return;
	}
	$state = (array) get_option( STATE, array() );
	$table = table();
	$lock  = 'echolot_' . md5( DB_NAME . $table );
	// phpcs:disable WordPress.DB.DirectDatabaseQuery
	// Two requests at once would send the same visits twice. The lock ends with its connection.
	if ( '1' !== $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, 0)', $lock ) ) ) {
		return;
	}
	for ( $round = 0; $round < 10; $round++ ) {
		$rows  = $wpdb->get_results( $wpdb->prepare( 'SELECT id, line FROM %i ORDER BY id LIMIT %d', $table, MOST_AT_ONCE ) );
		$state = array( 'tried' => time() ) + $state;
		// The token never travels in the open. The constant is for tests.
		if ( 0 !== strpos( $settings['url'], 'https://' ) && ! defined( 'ECHOLOT_LOGS_HTTP' ) ) {
			$state['answer'] = 'not_https';
			break;
		}
		$answer = wp_remote_post(
			$settings['url'],
			array(
				'headers'     => array(
					'Authorization' => 'Bearer ' . $settings['token'],
					'Content-Type'  => 'text/plain',
				),
				'body'        => implode( "\n", array_column( $rows, 'line' ) ),
				'timeout'     => 5,
				'redirection' => 0,
			)
		);
		$code            = (int) wp_remote_retrieve_response_code( $answer );
		$state['answer'] = is_wp_error( $answer ) ? $answer->get_error_message() : $code;
		$is_taken        = $code >= 200 && $code < 300;
		if ( $rows && ( $is_taken || 400 === $code || 413 === $code ) ) {
			$last = end( $rows );
			$wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE id <= %d', $table, $last->id ) );
			$state['bot'] = $last->line;
		}
		if ( ! $is_taken ) {
			break;
		}
		$state['sent'] = time();
		if ( count( $rows ) < MOST_AT_ONCE ) {
			break;
		}
	}
	update_option( STATE, $state, false );
	$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
	// phpcs:enable
}

start();
