<?php

namespace App\Services;

use DomainException;
use Symfony\Component\Process\Process;

final class MaterialReader
{
    private function run(array $command): string
    {
        $process = new Process($command, timeout: 40);
        try {
            $process->mustRun();
        } catch (\Exception $error) {
            throw new DomainException('تعذرت معالجة PDF على هذا الخادم. استخدم ملف TXT أو الصق النص مباشرة في حقل "أو أدخل النص".', previous: $error);
        }

        return $process->getOutput();
    }

    public function read(string $path): array
    {
        $pages = explode("\f", $this->run(['pdftotext', '-enc', 'UTF-8', $path, '-']));
        if (end($pages) === '') {
            array_pop($pages);
        }
        if (count($pages) > 30) {
            throw new DomainException('الحد الأقصى 30 صفحة.');
        }
        foreach ($pages as $index => &$page) {
            if (mb_strlen(trim($page)) >= 15) {
                continue;
            }
            $prefix = $path.'-ocr';
            $image = $prefix.'.png';
            try {
                $number = (string) ($index + 1);
                $this->run(['pdftoppm', '-f', $number, '-l', $number, '-r', '160', '-png', '-singlefile', $path, $prefix]);
                $page = $this->run(['tesseract', $image, 'stdout', '-l', 'ara+eng']);
            } finally {
                if (is_file($image)) {
                    unlink($image);
                }
            }
        }

        return $pages;
    }
}
