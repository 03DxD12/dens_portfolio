<?php
include 'config.php';

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    $name = trim($_POST['name'] ?? '');
    $email = trim($_POST['email'] ?? '');
    $rawPassword = $_POST['password'] ?? '';
    $phone = trim($_POST['phone'] ?? '');

    if ($name === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($rawPassword) < 8 || $phone === '') {
        http_response_code(400);
        echo "Invalid registration details.";
        exit;
    }

    $password = password_hash($rawPassword, PASSWORD_BCRYPT);

    $stmt = $conn->prepare("INSERT INTO users (name, email, password, phone) VALUES (?, ?, ?, ?)");
    if ($stmt) {
        $stmt->bind_param("ssss", $name, $email, $password, $phone);
        if ($stmt->execute()) {
            echo "Registration successful!";
        } else {
            http_response_code(500);
            echo "Unable to complete registration. Please try again.";
        }
        $stmt->close();
    } else {
        http_response_code(500);
        echo "Unable to process request.";
    }
}
?>
