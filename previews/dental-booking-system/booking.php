<?php
include 'config.php';

if ($_SERVER["REQUEST_METHOD"] === "POST") {
    $appointmentType = trim($_POST['appointmentType'] ?? '');
    $appointmentDate = trim($_POST['appointmentDate'] ?? '');
    $status = 'Pending';

    if ($appointmentType === '' || $appointmentDate === '') {
        http_response_code(400);
        echo "Missing required booking fields.";
        exit;
    }

    // Assuming user_id and dentist_id are predefined or retrieved from session/database
    $user_id = 1; // Example user ID
    $dentist_id = 1; // Example dentist ID

    $stmt = $conn->prepare("INSERT INTO appointments (user_id, dentist_id, appointment_type, appointment_date, status) VALUES (?, ?, ?, ?, ?)");
    if ($stmt) {
        $stmt->bind_param("iisss", $user_id, $dentist_id, $appointmentType, $appointmentDate, $status);
        if ($stmt->execute()) {
            echo "Appointment booked successfully!";
        } else {
            http_response_code(500);
            echo "Unable to book appointment. Please try again.";
        }
        $stmt->close();
    } else {
        http_response_code(500);
        echo "Unable to process request.";
    }
}
?>
