<?php
session_start();

$cart = unserialize(base64_decode($_COOKIE['cart']));
$filters = unserialize($_POST['filters']);

assert($_GET['check']);

$sort = create_function('$a,$b', 'return strcmp($a["' . $_GET['by'] . '"], $b["' . $_GET['by'] . '"]);');
usort($cart, $sort);

echo json_encode($cart);
