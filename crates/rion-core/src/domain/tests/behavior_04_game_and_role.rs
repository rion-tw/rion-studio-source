    #[test]
    fn game_and_role_store_domain_contracts() {
        {
            let mut games = Vec::new();
            create_game(
                &mut games,
                GameCreateInputRecord {
                    name: "Game".to_owned(),
                    default_launch_url: "https://example.test/play".to_owned(),
                    icon_image_data_url: Some("data:image/png;base64,AQ==".to_owned()),
                    cover_image_data_url: Some("data:image/png;base64,Ag==".to_owned()),
                },
            )
            .unwrap();
            assert_eq!(
                create_game(
                    &mut games,
                    GameCreateInputRecord {
                        name: " game ".to_owned(),
                        default_launch_url: "https://other.test/play".to_owned(),
                        icon_image_data_url: None,
                        cover_image_data_url: None,
                    }
                )
                .unwrap_err()
                .code(),
                "GAME_NAME_DUPLICATE"
            );
            assert!(
                create_game(
                    &mut games,
                    GameCreateInputRecord {
                        name: "Bad URL".to_owned(),
                        default_launch_url: "file:///tmp/game".to_owned(),
                        icon_image_data_url: None,
                        cover_image_data_url: None,
                    }
                )
                .is_err()
            );
            assert!(
                create_game(
                    &mut games,
                    GameCreateInputRecord {
                        name: "Bad image".to_owned(),
                        default_launch_url: "https://image.test/play".to_owned(),
                        icon_image_data_url: Some("https://image.test/icon.png".to_owned()),
                        cover_image_data_url: None,
                    }
                )
                .is_err()
            );
        };

        {
            let mut games = vec![game_record(json!({
                "id":"builtin-flyff-universe","source":"builtin",
                "builtinKey":"flyff-universe","name":"Flyff Universe",
                "defaultLaunchUrl":"https://override.test/play",
                "browserLaunchMode":"external",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            }))];
            let protected = update_game(
                &mut games,
                "builtin-flyff-universe",
                GameUpdateInputRecord {
                    name: Some("Renamed".to_owned()),
                    ..GameUpdateInputRecord::default()
                },
            )
            .unwrap_err();
            assert_eq!(protected.code(), "GAME_BUILTIN_FIELD_PROTECTED");
            let reset = reset_builtin_game(&mut games, "builtin-flyff-universe").unwrap();
            assert_eq!(reset.name, "Flyff Universe");
            assert_eq!(reset.default_launch_url, "https://universe.flyff.com/play");
            assert!(delete_game(&mut games, &[], "builtin-flyff-universe").is_err());
        };

        {
            // A reset must store the same normalized URL the seed and every
            // update path produce, so reset games still match seeded ones.
            let mut games = vec![game_record(json!({
                "id":"builtin-feifei-infinite-universe","source":"builtin",
                "builtinKey":"feifei-infinite-universe","name":"飞飞：无限宇宙",
                "defaultLaunchUrl":"https://override.test/play",
                "browserLaunchMode":"inherit",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            }))];
            let reset = reset_builtin_game(&mut games, "builtin-feifei-infinite-universe").unwrap();
            assert_eq!(reset.default_launch_url, "https://ffcli.ruiwoo.cn/");
            assert_eq!(
                normalize_http_url(&reset.default_launch_url, "GAME_URL_INVALID").unwrap(),
                reset.default_launch_url
            );
        };

        {
            let game = game_record(json!({
                "id":"g1","source":"custom","name":"Game",
                "defaultLaunchUrl":"https://example.test/play","browserLaunchMode":"inherit",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            }));
            let role = role_record(json!({
                "id":"r1","gameId":"g1","name":"Role",
                "launchUrl":"https://example.test/play","notes":"",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            }));
            let mut games = vec![game];
            let error = delete_game(&mut games, &[role], "g1").unwrap_err();
            assert_eq!(error.code(), "GAME_IN_USE");
            assert_eq!(games.len(), 1);
        };

        let games = vec![
            game_record(json!({
                "id":"g1","source":"custom","name":"One",
                "defaultLaunchUrl":"https://one.test/play","browserLaunchMode":"inherit",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            })),
            game_record(json!({
                "id":"g2","source":"custom","name":"Two",
                "defaultLaunchUrl":"https://two.test/play","browserLaunchMode":"inherit",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            })),
        ];

        {
            let mut roles = Vec::new();
            create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord {
                    tags: None,
                    page_settings: None,
                    game_id: "g1".to_owned(),
                    name: "Role".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            let mut copy = roles.clone();
            copy[0].name = "Changed".to_owned();
            assert_eq!(roles[0].name, "Role");
        };

        {
            let mut roles = Vec::new();
            let first = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "First".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            let second = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "Second".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            reorder_roles(&mut roles, &[second.id.clone(), first.id.clone()]).unwrap();
            assert_eq!(roles[0].id, second.id);
            assert_eq!(roles[1].id, first.id);
            assert_eq!(roles[0].updated_at, second.updated_at);
            let third = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "Third".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            assert_eq!(roles.last().unwrap().id, third.id);
        };

        {
            let role = role_record(json!({
                "id":"r1","gameId":"g1","name":"Role",
                "launchUrl":"https://one.test/play","notes":"",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            }));
            for order in [
                vec![],
                vec!["r1".to_owned(), "r1".to_owned()],
                vec!["missing".to_owned()],
            ] {
                let mut roles = vec![role.clone()];
                assert!(reorder_roles(&mut roles, &order).is_err());
                assert_eq!(roles[0].id, "r1");
            }
        };

        {
            let mut roles = Vec::new();
            let role = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "URL".to_owned(),
                    launch_url: Some("https://one.test/custom".to_owned()),
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            assert_eq!(role.launch_url, "https://one.test/custom");
            let updated = update_role(
                &games,
                &mut roles,
                &role.id,
                RoleUpdateInputRecord {
                    tags: None,
                    launch_url: Some("https://one.test/updated".to_owned()),
                    ..RoleUpdateInputRecord::default()
                },
            )
            .unwrap();
            assert_eq!(updated.launch_url, "https://one.test/updated");
        };

        {
            let mut roles = Vec::new();
            create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "Main".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            assert!(
                create_role(
                    &games,
                    &mut roles,
                    RoleCreateInputRecord { page_settings: None,
                        tags: None,
                        game_id: "g1".to_owned(),
                        name: " main ".to_owned(),
                        launch_url: None,
                        notes: None,
                        cover_image_data_url: None,
                        cover_image_dominant_color: None,
                    }
                )
                .is_err()
            );
        };

        {
            let mut roles = Vec::new();
            for game_id in ["g1", "g2"] {
                create_role(
                    &games,
                    &mut roles,
                    RoleCreateInputRecord { page_settings: None,
                        tags: None,
                        game_id: game_id.to_owned(),
                        name: "Main".to_owned(),
                        launch_url: None,
                        notes: None,
                        cover_image_data_url: None,
                        cover_image_dominant_color: None,
                    },
                )
                .unwrap();
            }
            assert_eq!(roles.len(), 2);
        };

        {
            let mut roles = Vec::new();
            let role = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "Before".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            let created_at = role.created_at.clone();
            let updated = update_role(
                &games,
                &mut roles,
                &role.id,
                RoleUpdateInputRecord {
                    tags: None,
                    name: Some("After".to_owned()),
                    ..RoleUpdateInputRecord::default()
                },
            )
            .unwrap();
            assert_eq!(updated.name, "After");
            assert_eq!(updated.created_at, created_at);
        };

        {
            let mut roles = Vec::new();
            let role = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "Covered".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: Some("data:image/png;base64,AQ==".to_owned()),
                    cover_image_dominant_color: Some("#123456".to_owned()),
                },
            )
            .unwrap();
            assert_eq!(
                role.cover_image_data_url.as_deref(),
                Some("data:image/png;base64,AQ==")
            );
            assert_eq!(role.cover_image_dominant_color.as_deref(), Some("#123456"));
        };

        {
            let mut roles = Vec::new();
            let role = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "Cover update".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            let updated = update_role(
                &games,
                &mut roles,
                &role.id,
                RoleUpdateInputRecord {
                    tags: None,
                    cover_image_data_url: Some("data:image/png;base64,Ag==".to_owned()),
                    set_cover_image_data_url: true,
                    cover_image_dominant_color: Some("#abcdef".to_owned()),
                    set_cover_image_dominant_color: true,
                    ..RoleUpdateInputRecord::default()
                },
            )
            .unwrap();
            assert!(updated.cover_image_data_url.is_some());
            let cleared = update_role(
                &games,
                &mut roles,
                &role.id,
                RoleUpdateInputRecord {
                    tags: None,
                    set_cover_image_data_url: true,
                    set_cover_image_dominant_color: true,
                    ..RoleUpdateInputRecord::default()
                },
            )
            .unwrap();
            assert!(cleared.cover_image_data_url.is_none());
            assert!(cleared.cover_image_dominant_color.is_none());
        };

        {
            let mut roles = Vec::new();
            let role = create_role(
                &games,
                &mut roles,
                RoleCreateInputRecord { page_settings: None,
                    tags: None,
                    game_id: "g1".to_owned(),
                    name: "No cover".to_owned(),
                    launch_url: None,
                    notes: None,
                    cover_image_data_url: None,
                    cover_image_dominant_color: None,
                },
            )
            .unwrap();
            assert!(role.cover_image_data_url.is_none());
            assert!(role.cover_image_dominant_color.is_none());
        };

        {
            let mut roles = Vec::new();
            assert!(
                create_role(
                    &games,
                    &mut roles,
                    RoleCreateInputRecord { page_settings: None,
                        tags: None,
                        game_id: "g1".to_owned(),
                        name: "Invalid cover".to_owned(),
                        launch_url: None,
                        notes: None,
                        cover_image_data_url: Some("https://example.test/cover.png".to_owned()),
                        cover_image_dominant_color: None,
                    }
                )
                .is_err()
            );
            assert!(
                create_role(
                    &games,
                    &mut roles,
                    RoleCreateInputRecord { page_settings: None,
                        tags: None,
                        game_id: "g1".to_owned(),
                        name: "Oversized cover".to_owned(),
                        launch_url: None,
                        notes: None,
                        cover_image_data_url: Some(format!(
                            "data:image/png;base64,{}",
                            "A".repeat(MAX_ROLE_COVER_DATA_URL_LENGTH)
                        )),
                        cover_image_dominant_color: None,
                    }
                )
                .is_err()
            );
        };

        {
            let mut roles = Vec::new();
            assert!(
                create_role(
                    &games,
                    &mut roles,
                    RoleCreateInputRecord { page_settings: None,
                        tags: None,
                        game_id: "g1".to_owned(),
                        name: "Bad URL".to_owned(),
                        launch_url: Some("file:///tmp/game".to_owned()),
                        notes: None,
                        cover_image_data_url: None,
                        cover_image_dominant_color: None,
                    }
                )
                .is_err()
            );
        };

        {
            let mut roles = Vec::new();
            assert!(
                create_role(
                    &games,
                    &mut roles,
                    RoleCreateInputRecord { page_settings: None,
                        tags: None,
                        game_id: "g1".to_owned(),
                        name: "Bad color".to_owned(),
                        launch_url: None,
                        notes: None,
                        cover_image_data_url: Some("data:image/png;base64,AQ==".to_owned()),
                        cover_image_dominant_color: Some("red".to_owned()),
                    }
                )
                .is_err()
            );
        };

        {
            let legacy = role_record(json!({
                "id":"legacy","gameId":"g1","name":"Legacy",
                "launchUrl":"https://one.test/play","notes":"",
                "coverImageDataUrl":"data:image/png;base64,AQ==",
                "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2026-01-01T00:00:00Z"
            }));
            assert!(legacy.cover_image_data_url.is_some());
            assert!(legacy.cover_image_dominant_color.is_none());
        };
    }

    #[test]
    fn image_data_urls_outside_the_stored_mime_types_fail_with_the_domain_code() {
        let game_with_icon = |icon: &str| GameCreateInputRecord {
            name: "Icon".to_owned(),
            default_launch_url: "https://example.test/play".to_owned(),
            icon_image_data_url: Some(icon.to_owned()),
            cover_image_data_url: None,
        };
        for icon in [
            "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
            "data:image/png;charset=utf-8;base64,AQ==",
            "data:image/PNG;base64,AQ==",
            "data:image/png,AQ==;base64,AQ==",
        ] {
            assert_eq!(
                create_game(&mut Vec::new(), game_with_icon(icon))
                    .unwrap_err()
                    .code(),
                "GAME_ICON_INVALID",
                "{icon}"
            );
        }
        for icon in [
            "data:image/png;base64,AQ==",
            "data:image/jpeg;base64,AQ==",
            "data:image/jpg;base64,AQ==",
            "data:image/webp;base64,AQ==",
            "data:image/gif;base64,AQ==",
        ] {
            assert_eq!(
                create_game(&mut Vec::new(), game_with_icon(icon))
                    .unwrap()
                    .icon_image_data_url
                    .as_deref(),
                Some(icon)
            );
        }
    }

    #[test]
    fn game_names_that_differ_only_in_case_are_duplicates_beyond_ascii() {
        let game = |name: &str| GameCreateInputRecord {
            name: name.to_owned(),
            icon_image_data_url: None,
            cover_image_data_url: None,
            default_launch_url: "https://example.test/play".to_owned(),
        };
        let mut games = Vec::new();
        create_game(&mut games, game("Élan")).unwrap();

        assert_eq!(
            create_game(&mut games, game("élan")).unwrap_err().code(),
            "GAME_NAME_DUPLICATE"
        );
    }
