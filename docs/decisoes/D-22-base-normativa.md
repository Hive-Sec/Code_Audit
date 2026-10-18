# D-22 — Base normativa da metodologia de revisão

KAN-58 · 2026-10-18 · Status: **decidido pelo Ysrael**; conferência jurídica (item "Pendente") continua aberta

## Fontes avaliadas

| Fonte | Licença | Estado | Papel proposto |
|---|---|---|---|
| Guia de Revisão de Código da OWASP (`OWASP/www-project-code-review-guide`) | CC BY-SA 4.0 | Repositório arquivado no GitHub; último commit em 2022-06-22; capítulos incompletos (spec 9.7) | **Estrutura e citação.** Sem copiar texto. |
| OWASP ASVS 5.0.0 (maio de 2025) | CC BY-SA 4.0 | Ativo (commit em 2026-10-15) | **Catálogo de requisitos de verificação** que as skills de controle citam por identificador (por exemplo, V6.2.1). |
| OWASP Top 10:2025 | CC BY-SA 4.0 | Publicado; categorias A01 a A10:2025, incluindo falhas na cadeia de suprimentos de software (A03) e tratamento de condições excepcionais (A10) | **Taxonomia** dos findings (`pattern_ref`). |
| CWE (MITRE) | Termos de uso do CWE: uso livre, inclusive comercial, com a condição de reproduzir o aviso de copyright e a licença em qualquer cópia | Ativo | **Identificador** do tipo de falha em cada finding. |
| `yaklang/hack-skills` (via `Hive-Sec/Hive-ciber-agent`) | MIT | Ativo | **Taxonomia complementar**, não copiada (D-23): BOLA/BFLA, lógica de negócio (corrida, manipulação de preço), confusão de JWT, confusão de dependência, exposição de `.git`. A licença MIT permitiria copiar, mas o conteúdo é roteiro de ataque ativo; entra só como referência de nome de classe, reescrita em texto próprio. |

Observação: as skills de terceiros que avaliei (D-23) citam a edição 2021 do Top 10; as skills da HIVE devem citar a 2025.

## Regra de uso proposta

1. **Texto próprio.** Toda skill da HIVE é escrita em texto próprio. Não se copia parágrafo, tabela nem lista das fontes CC BY-SA, porque a cópia obrigaria a abrir a skill sob a mesma licença.
2. **Citar por identificador.** Fontes entram como referência: ASVS por número de requisito, Top 10 por categoria, CWE por número, Guia por capítulo, sempre com o endereço. Os identificadores ficam nos metadados do finding (RF-IA-15).
3. **Cada skill declara `sources`.** Lista de referências usadas, com versão (ASVS 5.0.0, Top 10:2025).
4. **Cópia literal é exceção.** Trecho copiado fica em arquivo separado, com atribuição, e a skill que o contém deixa de ser fechada. Por padrão é proibido; só com decisão explícita do Ysrael.
5. **Aviso do CWE.** O copyright e a licença do MITRE vão no inventário de terceiros e nos materiais distribuídos que reproduzirem texto do CWE (por exemplo, o rodapé do relatório).
6. **Quem escreve e revisa.** Proposta: a equipe da HIVE escreve; uma segunda pessoa revisa o texto contra as fontes; o T-23 mede a qualidade antes de ir para produção.

## Cobertura

O Guia não cobre SSRF, desserialização nem criptografia em capítulo próprio (spec 9.7). As skills `hive-vuln-*` e `hive-control-*` dessas áreas partem do ASVS 5.0.0 e do Top 10:2025, com CWE como identificador.

## Pendente

- Conferência jurídica: citar por identificador e título de requisito não deve ser obra derivada, mas isso é parecer do jurídico (RN-49 e revisão da proposta).
- Decisão do Ysrael sobre a regra e sobre quem revisa.
- Confirmar o texto exato do aviso do CWE antes da primeira distribuição de relatório.
