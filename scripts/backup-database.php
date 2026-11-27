<?php
if ($argc !== 3) {
    exit(2);
}
$database = new PDO('sqlite:'.$argv[1]);
$database->prepare('VACUUM INTO ?')->execute([$argv[2]]);

