<?php
session_start();

$cart = unserialize($_SESSION['cart']);
$prefs = unserialize($_COOKIE['prefs'], ['allowed_classes' => false]);

assert($_GET['page'] !== '');

$db = new SQLite3('shop.db');
$db->createFunction('slug', 'slugify');
usort($cart, fn ($a, $b) => strcmp($a['name'], $b['name']));
