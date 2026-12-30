# Installing the forum on Apache

Adding the forum takes one file. Put this in a file called .htaccess:

    RewriteEngine On
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteRule . /index.php [L]

To hide the upload folder, add:

    Options -Indexes

    <Files "config.php">
      Require all denied
    </Files>
